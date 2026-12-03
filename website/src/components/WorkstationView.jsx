import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";

const initialYaw = 0.43;
const initialPitch = 0.48;
const ease = (amount) => amount * amount * (3 - 2 * amount);

export default function WorkstationView({
  steps,
  index,
  money,
  onReadyChange,
}) {
  const canvas = useRef(null);
  const controls = useRef(null);
  const selected = useRef(index);
  const pointer = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    selected.current = index;
    controls.current?.transition();
  }, [index]);

  useEffect(() => {
    let live = true;
    let workstation;
    let observer;
    let animation = 0;
    let yaw = initialYaw;
    let pitch = initialPitch;
    let start;
    let from;
    let reduced;
    const target = canvas.current;

    function paint(progress = 1) {
      workstation?.draw({
        yaw,
        pitch,
        zoom: 0.89,
        index: selected.current,
        transition: progress,
      });
    }

    function cancel() {
      cancelAnimationFrame(animation);
      animation = 0;
    }

    function animate({
      nextYaw = yaw,
      nextPitch = pitch,
      duration = 340,
    } = {}) {
      cancel();
      if (reduced.matches) {
        yaw = nextYaw;
        pitch = nextPitch;
        paint();
        return;
      }
      from = { yaw, pitch };
      start = undefined;
      function tick(now) {
        start ??= now;
        const progress = Math.min(1, (now - start) / duration);
        const curve = ease(progress);
        yaw = from.yaw + (nextYaw - from.yaw) * curve;
        pitch = from.pitch + (nextPitch - from.pitch) * curve;
        paint(curve);
        if (progress < 1) animation = requestAnimationFrame(tick);
      }
      animation = requestAnimationFrame(tick);
    }

    function onContextLost() {
      cancel();
      observer?.disconnect();
      controls.current = null;
      setReady(false);
      onReadyChange(false);
    }

    async function load() {
      try {
        const [{ createWorkstation }, images] = await Promise.all([
          import("./clor-workstation.js"),
          Promise.all(
            steps.map(async ({ image }) => {
              const capture = new Image();
              capture.src = image;
              await capture.decode();
              return capture;
            }),
          ),
          document.fonts.ready,
        ]);
        if (!live) return;
        reduced = matchMedia("(prefers-reduced-motion: reduce)");
        workstation = createWorkstation(
          target,
          images,
          steps.map((step) => ({
            ...step,
            value: money(step.amount),
          })),
        );
        const resize = () => {
          workstation.resize(
            target.clientWidth,
            target.clientHeight,
            Math.min(window.devicePixelRatio, 1.65),
          );
          paint();
        };
        controls.current = {
          transition() {
            animate({ duration: 405 });
          },
          rotate(direction) {
            animate({ nextYaw: yaw + direction * 0.34 });
          },
          reset() {
            const rotation = Math.round((yaw - initialYaw) / (2 * Math.PI));
            animate({
              nextYaw: initialYaw + 2 * Math.PI * rotation,
              nextPitch: initialPitch,
              duration: 470,
            });
          },
          drag(dx, dy) {
            cancel();
            yaw -= dx * 0.009;
            pitch = Math.max(0.12, Math.min(1.03, pitch - dy * 0.007));
            paint();
          },
        };
        observer = new ResizeObserver(resize);
        observer.observe(target);
        target.addEventListener("webglcontextlost", onContextLost);
        resize();
        if (!reduced.matches) {
          yaw = 0.75;
          pitch = 0.59;
          animate({
            nextYaw: initialYaw,
            nextPitch: initialPitch,
            duration: 940,
          });
        }
        setReady(true);
        onReadyChange(true);
      } catch {
        if (live) onReadyChange(false);
      }
    }

    load();
    return () => {
      live = false;
      target.removeEventListener("webglcontextlost", onContextLost);
      controls.current = null;
      cancel();
      observer?.disconnect();
      workstation?.dispose();
    };
  }, [steps, money, onReadyChange]);

  function startDrag(event) {
    if (!controls.current || !event.isPrimary || event.button !== 0) return;
    pointer.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add("is-dragging");
  }

  function drag(event) {
    const state = pointer.current;
    if (event.pointerId !== state?.id) return;
    controls.current?.drag(event.clientX - state.x, event.clientY - state.y);
    state.x = event.clientX;
    state.y = event.clientY;
  }

  function endDrag(event) {
    pointer.current = null;
    event.currentTarget.classList.remove("is-dragging");
  }

  return (
    <>
      <canvas
        className="workstation-canvas"
        aria-hidden="true"
        onPointerDown={startDrag}
        onPointerMove={drag}
        onLostPointerCapture={endDrag}
        ref={canvas}
      />
      {ready && (
        <div
          className="model-controls"
          role="group"
          aria-label="Rotate the 3D workstation"
        >
          <span>Drag to rotate</span>
          <button
            type="button"
            aria-label="Rotate model left"
            onClick={() => controls.current?.rotate(-1)}
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Rotate model right"
            onClick={() => controls.current?.rotate(1)}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Reset model view"
            onClick={() => controls.current?.reset()}
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
