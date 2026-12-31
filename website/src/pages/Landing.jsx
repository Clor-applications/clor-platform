import React, { useRef, useState } from "react";
import {
  ArrowRight,
  Database,
  FileText,
  Landmark,
  Play,
  ReceiptText,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { Link } from "../router.jsx";
import { SITE } from "../site.js";
import { useProducts } from "../catalogue.js";
import { AccountActions } from "../components/Blocks.jsx";
import LedgerMotion from "../components/LedgerMotion.jsx";
import WorkStories from "../components/WorkStories.jsx";
import PlatformHandoffs from "../components/PlatformHandoffs.jsx";
import "../styles/books-home.css";
import "../styles/sale.css";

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
    amount: salesRecord.total,
    description: "Invoice total",
    note: "₹10,000 taxable value + ₹1,800 GST",
  },
  {
    id: "payment",
    name: "Part-payment",
    title: "Receipt summary",
    icon: ReceiptText,
    image: filmPath + "/receipt.webp",
    amount: salesRecord.payment,
    description: "Payment received",
    note: "Allocated to " + salesRecord.invoice,
  },
  {
    id: "balance",
    name: "Balance due",
    title: "Customer ledger",
    icon: Landmark,
    image: filmPath + "/customer-balance.webp",
    amount: balance,
    description: "Balance outstanding",
    note: "After a payment of " + money(salesRecord.payment),
  },
];

/* How CLOR is built: the same three statements the About page makes, and where the data is kept. */
const storyFacts = [
  { icon: Users, title: "One employee record", text: "Add a person in People and the same employee record can be used for attendance and payroll." },
  { icon: ReceiptText, title: "Indian accounting and payroll", text: "GST invoices, TDS, provident fund, ESI and professional tax are part of the workflows." },
  { icon: ShieldCheck, title: "Company control", text: `Each company’s records are kept separately, in ${SITE.hosting}. You choose who has access and can export your data.` },
];

function SaleExample({ openFilm, watch }) {
  const [selected, select] = useState("balance");
  const preview = useRef(null);
  const source = useRef(null);
  const step = transactionSteps.find(({ id }) => id === selected);
  return (
    <section className="sale-example" aria-label="Sample sale in CLOR Books">
      <header>
        <span><img src="/brand/favicon.svg" width="25" height="25" alt="" /> CLOR Books</span>
        <span>Sample sale</span>
      </header>
      <div className="sale-paper">
        <div className="sale-customer">
          <h2>{salesRecord.customer}</h2>
          <span>{salesRecord.invoice}</span>
        </div>
        <div className="sale-readout" aria-live="polite" aria-atomic="true">
          <span>{step.description}</span>
          <strong>{money(step.amount)}</strong>
          <span>{step.note}</span>
          <svg className="sale-split" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="40" fill="none" stroke="#e0e9f8" strokeWidth="10" />
            <circle cx="50" cy="50" r="40" fill="none" stroke={selected === "payment" ? "#087b66" : "#295cc4"}
              strokeWidth="10" pathLength="100" strokeDasharray={100 * step.amount / salesRecord.total + " 100"}
              strokeLinecap="round" transform="rotate(-90 50 50)" />
            <step.icon x={33} y={33} width="34" height="34" strokeWidth="1.8" />
          </svg>
        </div>
        <div className="sale-steps" role="group" aria-label="Follow the sale">
          {transactionSteps.map(({ id, name, icon: Icon, amount }) => (
            <button key={id} type="button" aria-pressed={selected === id} onClick={() => select(id)}>
              <Icon size={18} aria-hidden="true" />
              <span>{name}</span>{' '}<strong>{money(amount)}</strong>
            </button>
          ))}
        </div>
        <a className="sale-document" href={step.image} ref={source} aria-haspopup="dialog"
          onClick={event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !preview.current?.showModal) return;
            event.preventDefault();
            preview.current.showModal();
          }}>
          View {step.title.toLowerCase()} <ArrowRight size={16} aria-hidden="true" />
        </a>
      </div>
      <dialog ref={preview} className="sale-document-dialog" aria-labelledby="sale-document-title"
        onClose={() => source.current?.focus()} onClick={event => { if (event.target === event.currentTarget) preview.current.close(); }}>
        <div className="dialog-header">
          <h2 id="sale-document-title">{step.title}</h2>
          <button type="button" aria-label="Close document" onClick={() => preview.current.close()}><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="sale-document-body">
          <img loading="lazy" src={step.image} alt={`${step.title} for ${salesRecord.customer}, ${salesRecord.invoice}. ${step.description} ${money(step.amount)}.`} />
          <a href={step.image} target="_blank" rel="noopener noreferrer">Open full size <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
      </dialog>
      <button type="button" className="sale-watch" aria-haspopup="dialog" onClick={openFilm} ref={watch}>
        <Play size={16} aria-hidden="true" /> Watch Books in action
      </button>
    </section>
  );
}

export default function Landing() {
  const products = useProducts();
  const dialog = useRef(null);
  const player = useRef(null);
  const watch = useRef(null);

  function openFilm() {
    // Browsers fetch a poster even inside a closed dialog with preload="none".
    if (!player.current.poster) player.current.poster = filmPath + "/walkthrough-poster.webp";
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
      <section className="sale-hero" aria-labelledby="product-home-heading">
        <LedgerMotion />
        <div className="home-wrap sale-layout">
          <div className="sale-copy">
            <h1 id="product-home-heading">Know what’s paid <span>and what’s due.</span></h1>
            <p>Send GST invoices, record payments and see each customer’s balance in CLOR Books. Add People, Attendance and Payroll when you need them.</p>
            <AccountActions />
          </div>
          <SaleExample openFilm={openFilm} watch={watch} />
        </div>
      </section>

      <nav
        className="product-directory home-wrap"
        aria-label="CLOR products"
      >
        {productLinks.map(([slug, description]) => {
          const product = products.find(
            (item) => item.slug === slug && item.status === "available",
          );
          if (!product) return null;
          return (
            <Link href={"/products/" + slug} key={slug} data-product={slug}>
              <img loading="lazy" fetchPriority="low" src={`/art/scenes/${slug}-scene.webp`} width="560" height="400" alt="" decoding="async" />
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
            <h2 id="clor-platform-heading">How the apps work.</h2>
          </div>
          <p>
            Choose an app to follow a sale, onboard an employee,
            review attendance or run payroll.
          </p>
        </div>
        <WorkStories products={products} />
      </section>

      <PlatformHandoffs />

      <section id="accountants" className="home-wrap nx-duo" aria-label="For accountants and for Tally users">
        <article className="nx-duo-part" aria-labelledby="accountants-heading">
          <p className="eyebrow">For CA firms</p>
          <h2 id="accountants-heading">Your clients’ books. Your own sign-in.</h2>
          <p>
            Work in a client’s Books workspace through an accountant
            invitation. The client chooses the company and apps you can open.
          </p>
          <ul className="nx-duo-facts" aria-label="Accountant access controls">
            <li>Client chooses access</li>
            <li>Engagement end date</li>
            <li>Named audit history</li>
          </ul>
          <Link className="cta cta-navy" href="/solutions/accounting-firms">
            Explore accountant access
          </Link>
        </article>
        <article className="nx-duo-part" aria-labelledby="migration-heading">
          <p className="eyebrow">For Tally users</p>
          <h2 id="migration-heading">Moving from Tally?</h2>
          <p>
            See how the CLOR connector and imports fit into a move, including
            what to do with your opening balances.
          </p>
          <div className="nx-duo-move" aria-hidden="true">
            <span><Database size={19} /> Tally</span>
            <i />
            <span><img src="/brand/favicon.svg" width="21" height="21" alt="" /> CLOR Books</span>
          </div>
          <Link className="cta cta-outline" href="/integrations">
            Explore the Tally connector
          </Link>
        </article>
      </section>

      <section className="nx-story" aria-labelledby="story-heading">
        <div className="home-wrap nx-story-inner">
          <div>
            <h2 id="story-heading">Made in Bengaluru, by people from tax, finance and IT.</h2>
            <p className="nx-story-lead">
              {SITE.company} builds CLOR in {SITE.city}. The team brings
              together experience in taxation, finance and IT, and builds
              accounting, HR, attendance and payroll for Indian businesses on
              one set of records.
            </p>
            <p className="nx-story-links">
              <Link href="/company/about">About the company</Link>
              <Link href="/company/team">Meet the team</Link>
            </p>
          </div>
          <ul className="nx-story-facts">
            {storyFacts.map(({ icon: Icon, title, text }, index) => (
              <li key={title} style={{ "--nx-i": index }}>
                <Icon aria-hidden="true" />
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="closing" aria-labelledby="books-close-heading">
        <div className="home-wrap closing-inner">
          <div>
            <h2 id="books-close-heading">See CLOR with your team.</h2>
            <p>
              Tell us how you handle accounting, attendance or payroll today,
              and we’ll walk through those same workflows in CLOR.
            </p>
          </div>
          <AccountActions showTrial={false} />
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
