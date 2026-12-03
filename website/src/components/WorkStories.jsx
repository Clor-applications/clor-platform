import { useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Link } from "../router.jsx";
import { Mark } from "./Brand.jsx";
import WorkMotionMedia from "./WorkMotionMedia.jsx";
import { WorkflowGraphic, workStories } from "./MotionGraphics.jsx";

const order = ["books", "people", "attendance", "payroll"];
const storyOutcomes = {
  books: ["GST invoice", "Receipt applied", "Customer ledger"],
  people: ["Employee record", "Joining checklist", "Employee app"],
  attendance: ["Punch captured", "Exceptions reviewed", "Month closed"],
  payroll: ["Paid days reviewed", "Payslips published", "Journal posted"],
};

function WorkStoryGraphic({ slug, steps }) {
  const [take, setTake] = useState(0);
  return (
    <>
      <div className="work-story-graphic" key={take} aria-hidden="true">
        <div className="work-story-rail" />
        {steps.map(({ icon: Icon, detail, label }, index) => (
          <div
            className="work-story-frame"
            key={label}
            style={{ "--story-step": index }}
          >
            <span className="work-story-frame-icon">
              <Icon size={21} strokeWidth={1.75} />
            </span>
            <span>{storyOutcomes[slug][index]}</span>
            {detail && <strong>{detail}</strong>}
          </div>
        ))}
      </div>
      <button
        className="work-story-replay"
        type="button"
        onClick={() => setTake((take) => take + 1)}
        aria-label="Replay the card animation"
      >
        <RotateCcw size={15} aria-hidden="true" /> Replay
      </button>
    </>
  );
}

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
            clip={"/films/overview/" + active.slug + "-card.mp4"}
            className="work-story-photo"
          >
            <WorkStoryGraphic slug={active.slug} steps={story.steps} />
          </WorkMotionMedia>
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
