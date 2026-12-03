import React, { useRef, useState } from "react";
import {
  ArrowRight,
  Box,
  Database,
  FileText,
  Landmark,
  Play,
  ReceiptText,
  X,
} from "lucide-react";
import { Link } from "../router.jsx";
import { useProducts } from "../catalogue.js";
import { demoFor } from "../site.js";
import WorkstationView from "../components/WorkstationView.jsx";
import OverviewStudio from "../components/OverviewStudio.jsx";
import { Mark } from "../components/Brand.jsx";
import WorkStories from "../components/WorkStories.jsx";
import PlatformHandoffs from "../components/PlatformHandoffs.jsx";
import "../styles/books-home.css";

const filmPath = "/films/books-walkthrough";
const productLinks = [
  ["books", "GST, sales and accounts"],
  ["people", "Employee records and onboarding"],
  ["attendance", "Shifts, leave and paid days"],
  ["payroll", "Pay runs and payslips"],
];
const salesRecord = {
  customer: "Mehta Interiors",
  invoice: "INV-0412",
  total: 11800,
  payment: 5000,
};
const balance = salesRecord.total - salesRecord.payment;
const money = (amount) => "₹" + amount.toLocaleString("en-IN");

const transactionSteps = [
  {
    id: "invoice",
    name: "GST invoice",
    title: "Tax invoice",
    icon: FileText,
    image: "/art/books-tax-invoice.webp",
    width: 1480,
    height: 875,
    amount: salesRecord.total,
    description: "Invoice total",
    note: salesRecord.customer + " · " + salesRecord.invoice,
    alt: "Deccan Hardware tax invoice INV-0412 for Mehta Interiors. Taxable value ₹10,000, CGST ₹900, SGST ₹900, total ₹11,800.",
  },
  {
    id: "payment",
    name: "Part-payment",
    title: "Receipt summary",
    icon: ReceiptText,
    image: filmPath + "/receipt.webp",
    width: 1575,
    height: 272,
    amount: salesRecord.payment,
    description: "Payment received",
    note: "Allocated to " + salesRecord.invoice,
    alt: "CLOR Books receipt summary. Total allocation and net into the account are both ₹5,000.",
  },
  {
    id: "balance",
    name: "Balance due",
    title: "Customer ledger",
    icon: Landmark,
    image: filmPath + "/customer-balance.webp",
    width: 1225,
    height: 225,
    amount: balance,
    description: "Balance outstanding",
    note: "After applying the part-payment",
    alt: "The Mehta Interiors customer ledger shows ₹6,800 outstanding on invoice INV-0412.",
  },
];

function TransactionPreview() {
  const [index, setIndex] = useState(0);
  const [modelReady, setModelReady] = useState(false);
  const buttons = useRef([]);
  const step = transactionSteps[index];

  function handleTabKey(event, tabIndex) {
    const count = transactionSteps.length;
    const next = {
      ArrowLeft: (tabIndex + count - 1) % count,
      ArrowRight: (tabIndex + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setIndex(next);
    buttons.current[next]?.focus();
  }

  return (
    <div className="transaction">
      <div
        className={modelReady ? "stage is-3d" : "stage"}
        id="transaction-view"
        role="tabpanel"
        aria-labelledby={"transaction-tab-" + step.id}
        tabIndex={0}
        data-step={step.id}
      >
        <div className="stage-label">
          <span aria-hidden="true" />
          Sample sale in CLOR Books
        </div>
        <div className="application">
          <div className="app-bar">
            <span className="app-icon" aria-hidden="true">
              <img src="/brand/favicon.svg" alt="" width="17" height="17" />
            </span>
            <span>CLOR Books</span>
            <span className="app-divider" aria-hidden="true" />
            <span>{step.title}</span>
          </div>
          <div className="app-body">
            <img
              key={step.id}
              src={step.image}
              width={step.width}
              height={step.height}
              alt={step.alt}
              fetchPriority={index === 0 ? "high" : undefined}
            />
          </div>
        </div>
        <WorkstationView
          steps={transactionSteps}
          index={index}
          money={money}
          onReadyChange={setModelReady}
        />
        <div className="amount" aria-live="polite" aria-atomic="true">
          <div className="amount-content" key={step.id}>
            <span className="amount-label">{step.description}</span>
            <strong>{money(step.amount)}</strong>
            <span className="amount-note">{step.note}</span>
          </div>
        </div>
      </div>
      <div className="step-tabs" role="tablist" aria-label="Sales workflow">
        {transactionSteps.map(({ id, name, icon: Icon }, tabIndex) => (
          <button
            type="button"
            key={id}
            id={"transaction-tab-" + id}
            role="tab"
            ref={(node) => {
              buttons.current[tabIndex] = node;
            }}
            aria-selected={index === tabIndex}
            aria-controls="transaction-view"
            tabIndex={index === tabIndex ? 0 : -1}
            onClick={() => setIndex(tabIndex)}
            onKeyDown={(event) => handleTabKey(event, tabIndex)}
          >
            <Icon size={16} aria-hidden="true" />
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Landing() {
  const products = useProducts();
  const dialog = useRef(null);
  const player = useRef(null);
  const watch = useRef(null);
  const [showTransaction, setShowTransaction] = useState(false);

  function openFilm() {
    dialog.current.showModal();
    player.current.play().catch(() => {});
  }

  function closeFilm() {
    player.current.pause();
    watch.current?.focus();
  }

  function handleBackdrop(event) {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    ) {
      dialog.current.close();
    }
  }

  return (
    <div className="product-home">
      <section className="overview-hero" aria-labelledby="product-home-heading">
        <div className="home-wrap overview-hero-inner">
          <div className="overview-intro motion-scene">
            <p className="eyebrow">Business software for India</p>
            <h1 id="product-home-heading">
              Run the business.
              <span>Keep it connected.</span>
            </h1>
            <p className="overview-summary">
              Start with GST accounting in CLOR Books. Bring employee records,
              attendance and payroll into the same workspace as your team grows.
            </p>
            <div className="actions">
              <a className="cta cta-orange" href="#platform-overview">
                Explore CLOR <ArrowRight size={17} aria-hidden="true" />
              </a>
              <button
                type="button"
                className="cta cta-outline"
                onClick={openFilm}
                ref={watch}
              >
                <Play size={15} aria-hidden="true" /> Watch Books in action
              </button>
            </div>
          </div>
          <OverviewStudio steps={transactionSteps} money={money} />
        </div>
      </section>

      <nav
        className="overview-product-rail home-wrap motion-scene"
        aria-label="CLOR products"
      >
        {productLinks.map(([slug, description], index) => {
          const product = products.find(
            (item) => item.slug === slug && item.status === "available",
          );
          if (!product) return null;
          return (
            <Link href={"/products/" + slug} key={slug}>
              <span
                className="overview-rail-mark"
                style={{ "--rail-step": index }}
              >
                <Mark product={product} size={42} />
              </span>
              <span>
                <strong>{product.name}</strong>
                <small>{description}</small>
              </span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          );
        })}
      </nav>

      <section
        className="home-wrap platform overview-platform"
        id="platform-overview"
        aria-labelledby="clor-platform-heading"
      >
        <div className="section-heading">
          <div>
            <p className="eyebrow">The CLOR platform</p>
            <h2 id="clor-platform-heading">See how work moves through CLOR.</h2>
          </div>
          <p>
            Explore how businesses raise invoices, onboard employees, review
            attendance and run payroll.
          </p>
        </div>
        <WorkStories products={products} />
      </section>

      <PlatformHandoffs />

      <section className="overview-books" aria-labelledby="workflow-heading">
        <div className="home-wrap">
          <div className="overview-books-example">
            <div className="workflow-copy">
              <p className="eyebrow">Inside CLOR Books</p>
              <h2 id="workflow-heading">Follow a sale to the ledger.</h2>
              <p>
                See a GST invoice, the receipt applied to it, and the balance
                that remains on the customer’s account.
              </p>
              <dl
                className="overview-invoice-totals"
                aria-label="Sample invoice INV-0412"
              >
                {transactionSteps.map((step) => (
                  <div key={step.id}>
                    <dt>{step.name}</dt>
                    <dd>{money(step.amount)}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="overview-invoice-stage motion-scene">
              <figure className="overview-invoice">
                <a
                  href="/art/books-tax-invoice.webp"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="View the full-size demo GST invoice"
                >
                  <img
                    src="/art/books-tax-invoice.webp"
                    width="1480"
                    height="875"
                    loading="lazy"
                    alt={transactionSteps[0].alt}
                  />
                </a>
                <figcaption>
                  Sample GST invoice · {salesRecord.invoice}
                </figcaption>
              </figure>
              <div className="overview-invoice-entries" aria-hidden="true">
                {transactionSteps
                  .slice(1)
                  .map(({ id, name, amount, icon: Icon }) => (
                    <div className="overview-invoice-entry" key={id}>
                      <Icon size={20} />
                      <span>{name}</span>
                      <strong>{money(amount)}</strong>
                    </div>
                  ))}
              </div>
            </div>
          </div>
          <details
            className="overview-demo-disclosure"
            id="walkthrough"
            onToggle={(event) => setShowTransaction(event.currentTarget.open)}
          >
            <summary>
              <Box size={18} aria-hidden="true" /> Explore the sale in 3D
            </summary>
            {showTransaction && <TransactionPreview />}
          </details>
        </div>
      </section>

      <section
        id="accountants"
        className="accountants"
        aria-labelledby="accountants-heading"
      >
        <div className="home-wrap practice">
          <div className="practice-copy">
            <p className="eyebrow">For CA firms</p>
            <h2 id="accountants-heading">
              Your clients’ books.
              <br /> Your own sign-in.
            </h2>
            <p>
              Work in a client’s Books workspace through an accountant
              invitation. The client chooses the company and apps you can open.
            </p>
            <Link className="cta cta-navy" href="/solutions/accounting-firms">
              Explore accountant access
            </Link>
          </div>
          <div className="practice-visual motion-scene">
            <div className="access-card">
              <div className="access-head">
                <img src="/brand/favicon.svg" width="23" height="23" alt="" />
                <span>Accountant access</span>
              </div>
              <img
                className="access-screen"
                src={filmPath + "/accountant-access.webp"}
                width="328"
                height="370"
                alt="CLOR Books shows accountant access is scoped to a company, can expire, and records actions under the accountant’s name."
                loading="lazy"
              />
            </div>
            <ul
              className="access-facts"
              aria-label="Accountant access controls"
            >
              <li>Client chooses access</li>
              <li>Engagement end date</li>
              <li>Named audit history</li>
            </ul>
          </div>
        </div>
      </section>

      <section
        className="home-wrap migration motion-scene"
        aria-labelledby="migration-heading"
      >
        <div>
          <h2 id="migration-heading">Moving from Tally?</h2>
          <p>
            See how the CLOR connector and imports fit into a move, including
            what to do with your opening balances.
          </p>
        </div>
        <div className="migration-handoff" aria-hidden="true">
          <div className="migration-token">
            <Database size={19} /> Tally
          </div>
          <span className="migration-connection">
            <ArrowRight size={16} />
          </span>
          <div className="migration-token">
            <img src="/brand/favicon.svg" width="21" height="21" alt="" /> CLOR
            Books
          </div>
        </div>
        <Link className="cta cta-outline" href="/integrations">
          Explore the Tally connector
        </Link>
      </section>

      <section className="closing" aria-labelledby="books-close-heading">
        <div className="home-wrap closing-inner">
          <div>
            <h2 id="books-close-heading">See CLOR with your team.</h2>
            <p>
              Tell us how you handle accounting, attendance or payroll today.
              We’ll walk through the workflows you need.
            </p>
          </div>
          <div className="actions">
            <Link className="cta cta-orange" href="/demo">
              Request a demo
            </Link>
            <Link className="closing-contact" href="/contact">
              Contact sales
            </Link>
          </div>
        </div>
      </section>

      <dialog
        ref={dialog}
        aria-labelledby="books-film-title"
        onClose={closeFilm}
        onClick={handleBackdrop}
      >
        <div className="dialog-header">
          <h2 id="books-film-title">From invoice to balance due</h2>
          <button
            type="button"
            aria-label="Close walkthrough"
            onClick={() => dialog.current.close()}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </div>
        <video
          ref={player}
          controls
          playsInline
          preload="none"
          poster={filmPath + "/walkthrough-poster.webp"}
        >
          <source
            src={filmPath + "/clor-books-walkthrough.mp4"}
            type="video/mp4"
          />
          <track
            kind="captions"
            src={filmPath + "/walkthrough.vtt"}
            srcLang="en"
            label="English"
          />
          <a href={filmPath + "/clor-books-walkthrough.mp4"}>
            Open the CLOR Books walkthrough
          </a>
        </video>
      </dialog>
    </div>
  );
}
