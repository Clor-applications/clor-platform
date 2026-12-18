import React, { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

// The poster is the hero’s own background. No video request until motion is
// allowed and the section is visible. A visitor's pause survives scrolling.
export default function LedgerMotion() {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const video = ref.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = !window.IntersectionObserver;
    let active = true;
    function sync() {
      const allowed = !reduce.matches && !navigator.connection?.saveData;
      if (!allowed || paused || !visible || document.hidden) {
        video.pause();
        if (!allowed) setReady(false);
        else if (paused && video.readyState >= 2) setReady(true);
        return;
      }
      if (!video.hasAttribute("src")) video.src = "/films/ledger-light.mp4";
      video.play().catch(error => {
        if (active && error.name !== "AbortError") setReady(false);
      });
    }
    const observer = window.IntersectionObserver && new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer?.observe(video);
    reduce.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      active = false;
      observer?.disconnect();
      reduce.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      video.pause();
    };
  }, [paused]);

  return <>
    <video className="ledger-light" ref={ref} muted loop playsInline aria-hidden="true" preload="none"
      onPlaying={() => { setPlaying(true); setReady(true); }} onPause={() => setPlaying(false)} onError={() => setReady(false)} />
    {ready && <button type="button" className="ledger-motion-toggle" onClick={() => setPaused(!paused)}
      aria-label={paused ? "Play background motion" : "Pause background motion"}>
      {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
    </button>}
  </>;
}
