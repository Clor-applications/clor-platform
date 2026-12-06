import { useRef, useState } from "react";
import { Link } from "../router.jsx";
import { Mark } from "./Brand.jsx";
import WorkMotionMedia from "./WorkMotionMedia.jsx";
import { WorkflowGraphic, workStories } from "./MotionGraphics.jsx";

const order = ["books", "people", "attendance", "payroll"];
export default function WorkStories({ products }) {
  const available = order
    .map((slug) =>
      products.find(
        (product) => product.slug === slug && product.status === "available",
      ),
    )
    .filter(Boolean);
  const [selected, setSelected] = useState("books");
  const tabs = useRef([]);
  const active =
    available.find((product) => product.slug === selected) ?? available[0];
  if (!active) return null;
  const story = workStories[active.slug];

  function handleKey(event, index) {
    const count = available.length;
    const next = {
      ArrowLeft: (index + count - 1) % count,
      ArrowRight: (index + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setSelected(available[next].slug);
    tabs.current[next]?.focus();
  }

  return (
    <div className="work-stories">
      <div
        className="work-story-tabs"
        role="tablist"
        aria-label="CLOR workflows"
      >
        {available.map((product, index) => (
          <button
            type="button"
            role="tab"
            id={"work-story-tab-" + product.slug}
            key={product.slug}
            aria-controls="work-story-panel"
            aria-selected={active.slug === product.slug}
            tabIndex={active.slug === product.slug ? 0 : -1}
            ref={(node) => {
              tabs.current[index] = node;
            }}
            onClick={() => setSelected(product.slug)}
            onKeyDown={(event) => handleKey(event, index)}
          >
            <Mark product={product} size={29} />
            {product.name}
          </button>
        ))}
      </div>
      <section
        role="tabpanel"
        id="work-story-panel"
        aria-labelledby={"work-story-tab-" + active.slug}
        tabIndex={0}
        className="work-story-panel"
        data-work-story={active.slug}
      >
        <div key={active.slug} className="work-story-content motion-scene">
          <WorkMotionMedia
            key={active.slug}
            slug={active.slug}
            story={story}
            className="work-story-photo"
          />
          <div className="work-story-copy">
            <div className="work-story-product">
              <Mark product={active} size={31} />
              CLOR {active.name}
            </div>
            <h3>{story.heading}</h3>
            <p>{story.description}</p>
            <WorkflowGraphic steps={story.steps} theme={active.slug} />
            <Link className="work-story-link" href={"/products/" + active.slug}>
              Explore CLOR {active.name}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
