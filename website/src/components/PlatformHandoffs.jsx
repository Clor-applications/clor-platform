import { useState } from "react";
import {
  BookOpen,
  FileText,
  Fingerprint,
  ReceiptText,
  RotateCcw,
  Users,
  Wallet,
} from "lucide-react";
import { Link } from "../router.jsx";

const lanes = [
  {
    name: "Sales to accounting",
    steps: [
      { label: "GST invoice", icon: FileText, colour: "#446caf" },
      { label: "Receipt", icon: ReceiptText, colour: "#795a9d" },
      { label: "Customer ledger", icon: BookOpen, colour: "#dd7a44" },
    ],
  },
  {
    name: "Employee record to payroll",
    steps: [
      { label: "People", icon: Users, colour: "#a277ba", route: "people" },
      {
        label: "Attendance",
        icon: Fingerprint,
        colour: "#b97543",
        route: "attendance",
      },
      { label: "Payroll", icon: Wallet, colour: "#468bb9", route: "payroll" },
      { label: "Books", icon: BookOpen, colour: "#dd7a44", route: "books" },
    ],
  },
];

export default function PlatformHandoffs() {
  const [run, setRun] = useState(0);
  return (
    <section
      className="home-wrap platform-handoffs"
      aria-labelledby="handoffs-heading"
    >
      <div className="section-heading">
        <div>
          <p className="eyebrow">How CLOR connects</p>
          <h2 id="handoffs-heading">See what reaches the books.</h2>
        </div>
        <p>
          Receipts update the customer ledger. Employee records, approved
          attendance and payroll feed the accounting workflow.
        </p>
      </div>
      <div className="platform-flow motion-scene">
        <header>
          <img
            src="/brand/clor-logo-b2-light.svg"
            alt="CLOR"
            width="110"
            height="28"
          />
          <button
            type="button"
            onClick={() => setRun((run) => run + 1)}
            aria-label="Replay the workflow animation"
          >
            <RotateCcw size={15} aria-hidden="true" /> Replay
          </button>
        </header>
        <div className="platform-flow-lanes" key={run}>
          {lanes.map(({ name, steps }, laneIndex) => (
            <div
              className="flow-lane"
              key={name}
              style={{ "--lane-delay": laneIndex * 1.1 }}
            >
              <h3>{name}</h3>
              <ol className="flow-steps">
                {steps.map(
                  ({ label, icon: Icon, colour, route }, stepIndex) => (
                    <li
                      key={label}
                      style={{
                        "--flow-index": stepIndex,
                        "--flow-colour": colour,
                      }}
                    >
                      {route ? (
                        <Link className="flow-tile" href={"/products/" + route}>
                          <Icon
                            aria-hidden="true"
                            size={20}
                            strokeWidth={1.65}
                          />
                          <span>{label}</span>
                        </Link>
                      ) : (
                        <span className="flow-tile">
                          <Icon
                            aria-hidden="true"
                            size={20}
                            strokeWidth={1.65}
                          />
                          <span>{label}</span>
                        </span>
                      )}
                    </li>
                  ),
                )}
              </ol>
              <div className="flow-signal" aria-hidden="true">
                <span />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
