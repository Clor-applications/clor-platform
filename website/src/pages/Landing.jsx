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
import TowerMotion from "../components/TowerMotion.jsx";
import HeroWork from "../components/HeroWork.jsx";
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

/* The four products as the hero's 3D scene shows them: name, one word for what it produces, one line. */
/* How CLOR is built: the same three statements the About page makes, and where the data is kept. */
const storyFacts = [
  { icon: Users, title: "One employee record", text: "Add a person in People and the same employee record can be used for attendance and payroll." },
  { icon: ReceiptText, title: "Indian accounting and payroll", text: "GST invoices, TDS, provident fund, ESI and professional tax are part of the workflows." },
  { icon: ShieldCheck, title: "Company control", text: `Each company’s records are kept separately, in ${SITE.hosting}. You choose who has access and can export your data.` },
];

const heroProducts = [
  { slug: "books", figure: "GST invoices", line: "Invoicing, accounting and inventory for Indian businesses.", accent: "#6d95ff" },
  { slug: "people", figure: "Onboarding", line: "Employee records, documents and an app for every employee.", accent: "#e58bf5" },
  { slug: "attendance", figure: "Paid days", line: "Biometric readers, phone punches, shifts, leave and month close.", accent: "#ffa64d" },
  { slug: "payroll", figure: "Payslips", line: "Salaries with PF, ESI, PT and TDS, posted into your books.", accent: "#4cc3f0" },
];

/* The product tiles lean a little toward the pointer; they settle when it leaves. */
function leanToPointer(event) {
  const tile = event.target.closest("a");
  for (const other of event.currentTarget.querySelectorAll("a")) {
    if (other !== tile) { other.style.removeProperty("--nx-tx"); other.style.removeProperty("--nx-ty"); }
  }
  if (!tile || event.pointerType === "touch") return;
  const box = tile.getBoundingClientRect();
  tile.style.setProperty("--nx-tx", (((event.clientX - box.left) / box.width) * 2 - 1).toFixed(3));
  tile.style.setProperty("--nx-ty", (((event.clientY - box.top) / box.height) * 2 - 1).toFixed(3));
}
function settle(event) {
  for (const tile of event.currentTarget.querySelectorAll("a")) { tile.style.removeProperty("--nx-tx"); tile.style.removeProperty("--nx-ty"); }
}

function FutureHero({ products }) {
  const items = heroProducts
    .map((item) => ({ ...item, product: products.find((p) => p.slug === item.slug && p.status === "available") }))
    .filter((item) => item.product)
    .map((item) => ({ ...item, name: item.product.name }));
  const [index, setIndex] = useState(0);
  return (
    <section className="nx-hero" aria-labelledby="product-home-heading">
      <div className="nx-hero-photo" aria-hidden="true" />
      <div className="nx-hero-sweep" aria-hidden="true" />
      <TowerMotion />
      <div className="home-wrap nx-hero-inner">
        <div className="nx-hero-copy">
          <h1 id="product-home-heading">Your whole business, moving as one.</h1>
          <p className="nx-hero-summary">
            Raise GST invoices in Books. Run your team in People, Attendance and Payroll.
            Switch on the product you need today and add the others as you grow.
          </p>
          <AccountActions />
        </div>
        <div className="nx-hero-stage">
          <HeroWork items={items} selected={Math.min(index, items.length - 1)} onSelect={setIndex} />
        </div>
      </div>
    </section>
  );
}

export default function Landing() {
  const products = useProducts();
  const dialog = useRef(null);
  const player = useRef(null);
  const watch = useRef(null);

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
      <FutureHero products={products} />

      <nav
        className="overview-product-rail home-wrap motion-scene"
        aria-label="CLOR products"
        onPointerMove={leanToPointer}
        onPointerLeave={settle}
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
            <h2 id="clor-platform-heading">Watch work move through CLOR.</h2>
          </div>
          <p>
            Four jobs, start to finish: an invoice raised, an employee onboarded,
            a month of attendance reviewed, a pay run completed.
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
              <h2 id="workflow-heading">One sale, traced to the ledger.</h2>
              <p>
                A GST invoice, the receipt applied to it, and the balance left on
                the customer’s account, each linked to the one before.
              </p>
              <button
                type="button"
                className="cta cta-outline books-film-trigger"
                onClick={openFilm}
                ref={watch}
              >
                <Play size={15} aria-hidden="true" /> Watch Books in action
              </button>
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
        </div>
      </section>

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
            <h2 id="books-close-heading">Bring your team. See it run.</h2>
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
