import { useRef } from "react";

/*
 * A piece of work shown as three glass cards standing in space, one per step,
 * with a line of light running from each to the next. It takes the place of a
 * photograph: built in code from the same steps the page lists beside it, and
 * it leans toward the pointer. Decorative for a screen reader, which is given
 * the steps as one sentence.
 */
const ACCENT = { books: "#6d95ff", people: "#e58bf5", attendance: "#ffa64d", payroll: "#4cc3f0", projects: "#5cc8dc", timesheet: "#b9c1cf" };

export default function WorkStage({ slug, steps, className = "" }) {
  const stage = useRef(null);

  function lean(event) {
    if (event.pointerType === "touch") return;
    const box = stage.current.getBoundingClientRect();
    stage.current.style.setProperty("--ws-x", (((event.clientX - box.left) / box.width) * 2 - 1).toFixed(3));
    stage.current.style.setProperty("--ws-y", (((event.clientY - box.top) / box.height) * 2 - 1).toFixed(3));
  }
  function settle() {
    stage.current.style.removeProperty("--ws-x");
    stage.current.style.removeProperty("--ws-y");
  }

  return (
    <div
      className={("nx-stage " + className).trim()}
      ref={stage}
      role="img"
      aria-label={"Three steps: " + steps.map((step) => step.label + (step.detail ? ", " + step.detail : "")).join("; ") + "."}
      style={{ "--ws-accent": ACCENT[slug] || ACCENT.books }}
      onPointerMove={lean}
      onPointerLeave={settle}
    >
      <div className="nx-stage-floor" aria-hidden="true" />
      <div className="nx-stage-space" aria-hidden="true">
        {steps.map(({ icon: Icon, label, detail }, index) => (
          <div className="nx-stage-card" key={label} style={{ "--ws-i": index }}>
            <span className="nx-stage-icon">
              <Icon size={22} strokeWidth={1.75} />
            </span>
            <span className="nx-stage-label">{label}</span>
            {detail && <strong>{detail}</strong>}
            <span className="nx-stage-step">Step {index + 1} of {steps.length}</span>
          </div>
        ))}
        <svg className="nx-stage-wire" viewBox="0 0 600 400" preserveAspectRatio="none">
          <path d="M70 318 C 190 300, 210 215, 300 205 S 430 110, 540 84" pathLength="1" />
          <circle r="5">
            <animateMotion dur="3.2s" repeatCount="indefinite" path="M70 318 C 190 300, 210 215, 300 205 S 430 110, 540 84" />
          </circle>
        </svg>
      </div>
    </div>
  );
}
