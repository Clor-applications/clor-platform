import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "../router.jsx";
import { Mark } from "./Brand.jsx";
import { workStories } from "./MotionGraphics.jsx";

/*
 * One piece of work per product, shown as a timeline: first, then, done. The
 * product chips above switch it, and it moves on by itself, one step at a time
 * and then to the next product, so the section is never still. Choosing a chip
 * starts that product's timeline from its first step.
 */
const order = ["books", "people", "attendance", "payroll"];
const ACCENT = { books: "#3f6ae0", people: "#b23fc8", attendance: "#c7741a", payroll: "#1787b8" };
const WHEN = ["First", "Then", "Done"];
const BEAT = 1700;

export default function WorkStories({ products }) {
  const available = order
    .map((slug) => products.find((product) => product.slug === slug && product.status === "available"))
    .filter(Boolean);
  const [at, setAt] = useState({ product: 0, step: 0 });

  useEffect(() => {
    if (!available.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const timer = setTimeout(() => {
      setAt(({ product, step }) => (step < 3 ? { product, step: step + 1 } : { product: (product + 1) % available.length, step: 0 }));
    }, BEAT);
    return () => clearTimeout(timer);
  }, [at, available.length]);

  if (!available.length) return null;
  const active = available[Math.min(at.product, available.length - 1)];
  const story = workStories[active.slug];

  return (
    <div className="nx-line" style={{ "--nx-accent": ACCENT[active.slug] }}>
      <div className="nx-line-chips" role="group" aria-label="CLOR products">
        {available.map((product, index) => (
          <button
            type="button"
            key={product.slug}
            aria-pressed={index === at.product}
            style={{ "--nx-accent": ACCENT[product.slug] }}
            onClick={() => setAt({ product: index, step: 0 })}
          >
            <Mark product={product} size={28} />
            {product.name}
          </button>
        ))}
      </div>
      <div className="nx-line-body" key={active.slug}>
        <div className="nx-line-copy">
          <h3>{story.heading}</h3>
          <p>{story.description}</p>
          <Link href={"/products/" + active.slug}>
            Explore CLOR {active.name} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <ol className="nx-line-steps" style={{ "--done": Math.min(at.step, 2) / 2 }}>
          {story.steps.map(({ icon: Icon, label, detail }, step) => (
            <li key={label} data-on={step <= at.step}>
              <span className="nx-line-when">{WHEN[step]}</span>
              <span className="nx-line-node" aria-hidden="true">
                <Icon size={20} strokeWidth={1.75} />
              </span>
              <span className="nx-line-card">
                <b>{label}</b>
                {detail && <strong>{detail}</strong>}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
