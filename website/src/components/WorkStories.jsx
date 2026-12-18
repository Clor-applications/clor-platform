import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "../router.jsx";
import { Mark } from "./Brand.jsx";
import { workStories } from "./MotionGraphics.jsx";

/* Keep the selected product and all its steps visible while visitors read. */
const order = ["books", "people", "attendance", "payroll"];
const ACCENT = { books: "#3f6ae0", people: "#b23fc8", attendance: "#c7741a", payroll: "#1787b8" };
const WHEN = ["First", "Then", "Done"];

export default function WorkStories({ products }) {
  const available = order
    .map((slug) => products.find((product) => product.slug === slug && product.status === "available"))
    .filter(Boolean);
  const [selected, select] = useState("books");
  const active = available.find(({ slug }) => slug === selected) || available[0];
  if (!active) return null;
  const story = workStories[active.slug];

  return (
    <div className="nx-line" style={{ "--nx-accent": ACCENT[active.slug] }}>
      <div className="nx-line-chips" role="group" aria-label="CLOR products">
        {available.map((product) => (
          <button
            type="button"
            key={product.slug}
            aria-pressed={product.slug === active.slug}
            style={{ "--nx-accent": ACCENT[product.slug] }}
            onClick={() => select(product.slug)}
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
        <ol className="nx-line-steps" style={{ "--done": 1 }}>
          {story.steps.map(({ icon: Icon, label, detail }, step) => (
            <li key={label} data-on="true">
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
