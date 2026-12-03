import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Building2,
  CalendarDays,
  Clock3,
  FileText,
  Fingerprint,
  FolderOpen,
  KeyRound,
  Link2,
  ListChecks,
  ReceiptText,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";

export const workStories = {
  books: {
    image: "/films/workflows/books-work.webp",
    alt: "A business owner working on an invoice at the counter of a hardware showroom",
    heading: "From an invoice to the customer’s balance.",
    description:
      "Raise a GST invoice, apply the receipt to that invoice, and see the outstanding balance in the ledger.",
    steps: [
      { label: "Raise GST invoice", detail: "₹11,800", icon: FileText },
      { label: "Apply part-payment", detail: "₹5,000", icon: ReceiptText },
      { label: "Check balance", detail: "₹6,800 due", icon: BookOpen },
    ],
  },
  people: {
    image: "/films/workflows/people-work.webp",
    alt: "An HR lead walking a new employee through their onboarding",
    heading: "Give every new joiner one employee record.",
    description:
      "HR adds the employee, assigns the joining checklist, and invites the new joiner to the employee app.",
    steps: [
      { label: "Add the employee", icon: Users },
      { label: "Run the joining checklist", icon: ListChecks },
      { label: "Invite to the app", icon: KeyRound },
    ],
  },
  attendance: {
    image: "/films/workflows/attendance-work.webp",
    alt: "An employee using a fingerprint time reader as they arrive for a shift",
    heading: "Turn a reader punch into approved time.",
    description:
      "Capture the punch, review shift exceptions, and close the attendance month before Payroll uses the totals.",
    steps: [
      { label: "Capture a punch", icon: Fingerprint },
      { label: "Review exceptions", icon: Clock3 },
      { label: "Close attendance", icon: CalendarDays },
    ],
  },
  payroll: {
    image: "/films/workflows/payroll-work.webp",
    alt: "A payroll specialist reviewing the monthly pay run at her desk",
    heading: "Take a pay run from review to Books.",
    description:
      "Review paid days and deductions, publish payslips, and post the approved journal to Books.",
    steps: [
      { label: "Review paid days", icon: CalendarDays },
      { label: "Publish payslips", icon: Wallet },
      { label: "Post to Books", icon: BookOpen },
    ],
  },
  projects: {
    image: "/films/workflows/projects-work.webp",
    alt: "Two colleagues planning an upcoming project at a table",
    steps: [
      { label: "Plan milestones", icon: FolderOpen },
      { label: "Assign work", icon: Users },
      { label: "Follow project costs", icon: Wallet },
    ],
  },
  timesheet: {
    image: "/films/workflows/timesheet-work.webp",
    alt: "A consultant logging working time at a laptop",
    steps: [
      { label: "Log hours", icon: Clock3 },
      { label: "Review time", icon: ListChecks },
      { label: "Bill approved hours", icon: ReceiptText },
    ],
  },
};

export const accountantSteps = [
  { label: "Accept the invitation", icon: KeyRound },
  { label: "Open the client workspace", icon: Building2 },
  { label: "Review the audit trail", icon: ShieldCheck },
];

export function WorkflowGraphic({ steps, theme = "books", compact = false }) {
  return (
    <ol
      className={
        "workflow-graphic" + (compact ? " workflow-graphic--compact" : "")
      }
      data-workflow={theme}
    >
      {steps.map(({ label, detail, icon: Icon }, index) => (
        <li key={label} style={{ "--workflow-index": index }}>
          <span className="workflow-node" aria-hidden="true">
            <Icon size={16} strokeWidth={1.7} />
          </span>
          <span className="workflow-label">{label}</span>
          {detail && <strong className="workflow-detail">{detail}</strong>}
        </li>
      ))}
    </ol>
  );
}

const panels = {
  integrations: [
    { from: "Tally", to: "Books", icon: Link2 },
    { from: "Biometric reader", to: "Attendance", icon: Fingerprint },
    { from: "Company directory", to: "CLOR access", icon: KeyRound },
  ],
  security: [
    { from: "Company access", to: "Roles", icon: ShieldCheck },
    { from: "Sensitive changes", to: "Approvals", icon: BadgeCheck },
    { from: "Recorded actions", to: "Audit history", icon: ListChecks },
  ],
  pricing: [
    { from: "Choose products", to: "Your team’s plan", icon: FolderOpen },
    { from: "Add a product", to: "Its own subscription", icon: Wallet },
  ],
};

export function MastheadMotion({ theme }) {
  const rows = panels[theme];
  if (!rows) return <BrandMotion />;
  return (
    <div className="motion-panel motion-scene" data-motion-panel={theme}>
      <img
        src="/brand/clor-logo-b2-light.svg"
        width="94"
        height="24"
        alt="CLOR"
      />
      <ul>
        {rows.map(({ from, to, icon: Icon }, index) => (
          <li key={from} style={{ "--workflow-index": index }}>
            <Icon size={15} aria-hidden="true" />
            <span>{from}</span>
            <ArrowRight
              size={13}
              aria-hidden="true"
              className="motion-connector"
            />
            <strong>{to}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BrandMotion({ light = true }) {
  return (
    <span
      className={
        "brand-motion" + (light ? "" : " brand-motion--light-background")
      }
      aria-hidden="true"
    >
      <img
        src={
          light ? "/brand/clor-logo-b2-light.svg" : "/brand/clor-logo-b2.svg"
        }
        width="141"
        height="36"
        alt=""
      />
    </span>
  );
}
