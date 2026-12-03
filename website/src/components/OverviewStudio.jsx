import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

const assets = "/films/overview/ledger-studio";

export default function OverviewStudio({ steps, money }) {
  const canvas = useRef(null);
  const video = useRef(null);
  const controls = useRef(null);
  const drag = useRef(null);
  const playing = useRef(false);
  const selection = useRef(null);
  const userPlayback = useRef(null);
  const [mode, setMode] = useState("poster");
  const [isPlaying, setIsPlaying] = useState(false);
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState(null);
  const [videoReady, setVideoReady] = useState(false);

  useEffect(() => {
    const target = canvas.current;
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    let scene;
    let current = true;
    let frame = 0;
    let previous;
    let time = 0;
    let yaw = 0;
    let pitch = 0;
    let weights = [1, 0, 0];
    let resizeObserver;
    let onScreen = false;

    function cancel() {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = undefined;
    }

    function updateFrame(now) {
      frame = 0;
      const delta =
        previous == null ? 0 : Math.min(0.08, (now - previous) / 1000);
      previous = now;
      if (playing.current) time += delta;
      const index = selection.current;
      if (index != null) {
        weights = weights.map((weight, i) => {
          const goal = Number(i === index);
          return preference.matches || !playing.current
            ? goal
            : weight + (goal - weight) * (1 - Math.exp(-delta * 7));
        });
      }
      scene.draw(time, yaw, pitch, index == null ? undefined : weights);
      if (onScreen && playing.current)
        frame = requestAnimationFrame(updateFrame);
    }

    function sync() {
      playing.current = userPlayback.current ?? !preference.matches;
      setIsPlaying(playing.current);
      cancel();
      if (onScreen) frame = requestAnimationFrame(updateFrame);
    }

    function syncPreference() {
      if (controls.current) sync();
      else {
        playing.current = userPlayback.current ?? !preference.matches;
        setIsPlaying(playing.current);
      }
    }

    const intersection = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      setVisible(onScreen);
      if (!onScreen) cancel();
      else if (scene && controls.current && !frame)
        frame = requestAnimationFrame(updateFrame);
    });
    intersection.observe(target);
    preference.addEventListener("change", syncPreference);

    function showVideoFallback() {
      cancel();
      resizeObserver?.disconnect();
      controls.current = null;
      setMode("video");
      syncPreference();
    }

    function contextLost(event) {
      event.preventDefault();
      showVideoFallback();
    }

    async function load() {
      try {
        const [{ createOverviewScene }] = await Promise.all([
          import("./overview-scene.js"),
          document.fonts.ready,
        ]);
        if (!current) return;
        scene = createOverviewScene(target);
        const resize = () => {
          const width = target.clientWidth;
          const height = target.clientHeight;
          if (!width || !height) return;
          scene.resize(
            width,
            height,
            Math.min(devicePixelRatio, width < 560 ? 1.5 : 1.8),
          );
          scene.draw(
            time,
            yaw,
            pitch,
            selection.current == null ? undefined : weights,
          );
        };
        controls.current = {
          sync,
          show() {
            if (!frame) updateFrame(performance.now());
          },
          rotate(dx, dy) {
            yaw = Math.max(-0.64, Math.min(0.44, yaw - dx * 0.006));
            pitch = Math.max(-2, Math.min(2, pitch + dy * 0.024));
            if (!frame) updateFrame(performance.now());
          },
        };
        target.addEventListener("webglcontextlost", contextLost);
        resize();
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(target);
        sync();
        setMode("scene");
      } catch {
        if (current) showVideoFallback();
      }
    }
    load();
    return () => {
      current = false;
      cancel();
      controls.current = null;
      intersection.disconnect();
      resizeObserver?.disconnect();
      preference.removeEventListener("change", syncPreference);
      target.removeEventListener("webglcontextlost", contextLost);
      scene?.dispose();
    };
  }, []);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    if (isPlaying && visible) player.play().catch(() => {});
    else player.pause();
  }, [mode, isPlaying, visible]);

  useEffect(() => {
    const player = video.current;
    if (!player || active == null) return;
    function seek() {
      player.currentTime = [0, 3.33, 6.67][active];
    }
    if (player.readyState) {
      seek();
      return;
    }
    player.addEventListener("loadedmetadata", seek, { once: true });
    player.preload = "auto";
    return () => player.removeEventListener("loadedmetadata", seek);
  }, [mode, active]);

  function togglePlayback() {
    userPlayback.current = !playing.current;
    if (controls.current) controls.current.sync();
    else {
      playing.current = userPlayback.current;
      setIsPlaying(playing.current);
    }
  }

  function focusStep(index) {
    selection.current = index;
    setActive(index);
    controls.current?.show();
  }

  return (
    <div className="overview-studio" data-hero-media={mode}>
      <div className="overview-viewport">
        <img
          src={assets + ".webp"}
          width="1320"
          height="924"
          alt=""
          fetchPriority="high"
        />
        {mode === "video" && (
          <video
            ref={video}
            className={videoReady ? "is-visible" : undefined}
            src={assets + ".mp4"}
            muted
            loop
            playsInline
            preload="none"
            aria-hidden="true"
            onLoadedData={() => setVideoReady(true)}
          />
        )}
        <canvas
          ref={canvas}
          className="overview-canvas"
          aria-hidden="true"
          onPointerDown={(event) => {
            if (mode !== "scene" || event.button !== 0) return;
            drag.current = { x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!drag.current) return;
            controls.current?.rotate(
              event.clientX - drag.current.x,
              event.clientY - drag.current.y,
            );
            drag.current = { x: event.clientX, y: event.clientY };
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        />
      </div>
      <div className="overview-studio-toolbar">
        <div
          className="overview-studio-steps"
          role="group"
          aria-label="Sample sale in CLOR Books"
        >
          {steps.map((step, index) => (
            <button
              key={step.id}
              type="button"
              aria-pressed={active === index}
              aria-label={step.name + ", " + money(step.amount)}
              onClick={() => focusStep(index)}
            >
              <step.icon size={15} aria-hidden="true" />
              {step.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="overview-studio-play"
          aria-label={isPlaying ? "Pause 3D motion" : "Play 3D motion"}
          onClick={togglePlayback}
        >
          {isPlaying ? (
            <Pause size={16} aria-hidden="true" />
          ) : (
            <Play size={16} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}
