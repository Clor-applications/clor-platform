import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

const clips = {
  people: "/films/workflows/people-motion.mp4",
  attendance: "/films/workflows/attendance-motion.mp4",
  payroll: "/films/workflows/payroll-motion.mp4",
};

export default function WorkMotionMedia({
  slug,
  story,
  className,
  eager = false,
  clip = clips[slug],
  children,
}) {
  const file = clip;
  const player = useRef(null);
  const container = useRef(null);
  const manuallyPaused = useRef(false);
  const [visibleFrames, setVisibleFrames] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!file) return undefined;
    const video = player.current;
    const choice = matchMedia("(prefers-reduced-motion: reduce)");
    let inView = !("IntersectionObserver" in window);
    video.muted = true;

    function sync() {
      if (!inView || choice.matches || manuallyPaused.current) {
        video.pause();
        return;
      }
      if (!video.getAttribute("src")) video.src = file;
      video.play().catch(() => {});
    }

    const observer =
      "IntersectionObserver" in window
        ? new IntersectionObserver(
            ([entry]) => {
              inView = entry.isIntersecting;
              sync();
            },
            { threshold: 0.16 },
          )
        : undefined;
    observer?.observe(container.current);
    choice.addEventListener("change", sync);
    sync();
    return () => {
      observer?.disconnect();
      choice.removeEventListener("change", sync);
      video.pause();
    };
  }, [file]);

  function toggle() {
    const video = player.current;
    manuallyPaused.current = !video.paused;
    if (manuallyPaused.current) video.pause();
    else video.play().catch(() => {});
  }

  return (
    <div className={className} ref={container}>
      <img
        src={story.image}
        alt={story.alt}
        width="1536"
        height="1024"
        loading={eager ? undefined : "lazy"}
        fetchPriority={eager ? "high" : undefined}
      />
      {file && (
        <>
          <video
            ref={player}
            className={
              "work-motion-video" + (visibleFrames ? " has-frames" : "")
            }
            data-motion-subject={slug}
            muted
            loop
            playsInline
            preload="none"
            aria-hidden="true"
            tabIndex={-1}
            onPlaying={() => {
              setVisibleFrames(true);
              setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            onError={() => {
              setVisibleFrames(false);
              setPlaying(false);
            }}
          />
          {visibleFrames && (
            <button
              type="button"
              className="work-motion-toggle"
              aria-label={
                playing ? "Pause workflow video" : "Play workflow video"
              }
              onClick={toggle}
            >
              {playing ? (
                <Pause size={15} aria-hidden="true" />
              ) : (
                <Play size={15} aria-hidden="true" />
              )}
            </button>
          )}
        </>
      )}
      {children}
    </div>
  );
}
