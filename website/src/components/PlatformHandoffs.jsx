import { BookOpen, FileText, Fingerprint, ReceiptText, Users, Wallet } from "lucide-react";
import { Link } from "../router.jsx";

/*
 * How the products hand work to each other: what reaches the books, said in
 * three lines on the left and drawn on the right as two lanes that a light
 * keeps running along, into Books at the end of each.
 */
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
      { label: "Attendance", icon: Fingerprint, colour: "#b97543", route: "attendance" },
      { label: "Payroll", icon: Wallet, colour: "#468bb9", route: "payroll" },
      { label: "Books", icon: BookOpen, colour: "#dd7a44", route: "books" },
    ],
  },
];
const points = [
  "Receipts update the customer ledger.",
  "Employee records and approved attendance feed payroll.",
  "Payroll is posted into the accounting workflow.",
];

export default function PlatformHandoffs() {
  return (
    <section className="home-wrap platform-handoffs nx-hand" aria-labelledby="handoffs-heading">
      <div className="nx-hand-copy">
        <p className="eyebrow">How CLOR connects</p>
        <h2 id="handoffs-heading">See what reaches the books.</h2>
        <ul>
          {points.map((point, index) => (
            <li key={point} style={{ "--i": index }}>
              <span aria-hidden="true" />
              {point}
            </li>
          ))}
        </ul>
      </div>
      <div className="nx-hand-lanes">
        {lanes.map(({ name, steps }, lane) => (
          <div className="nx-hand-lane" key={name} style={{ "--lane": lane, "--count": steps.length }}>
            <h3>{name}</h3>
            <ol>
              {steps.map(({ label, icon: Icon, colour, route }, step) => {
                const body = (
                  <>
                    <span className="nx-hand-node" aria-hidden="true">
                      <Icon size={22} strokeWidth={1.75} />
                    </span>
                    {label}
                  </>
                );
                return (
                  <li key={label} style={{ "--nx-accent": colour, "--step": step }}>
                    {route ? <Link href={"/products/" + route}>{body}</Link> : <span>{body}</span>}
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}
