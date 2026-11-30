import React, { useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Play, X } from 'lucide-react';
import { Link } from '../router.jsx';
import { useProducts } from '../catalogue.js';
import { demoFor } from '../site.js';
import { Mark } from '../components/Brand.jsx';
import '../styles/books-home.css';

const sale = { customer: 'Mehta Interiors', invoice: 'INV-0412', receipt: 'RCPT-0186', qty: 100, rate: 100, paid: 5000 };
const taxable = sale.qty * sale.rate;
const tax = taxable * 0.09;
const total = taxable + 2 * tax;
const due = total - sale.paid;
const money = amount => '₹' + amount.toLocaleString('en-IN');
const steps = [
  ['Invoice', 'Raise a GST invoice', 'A hardware distributor sells 100 brass hinges to Mehta Interiors. The invoice records the sale, tax and amount owed.'],
  ['Receipt', 'Apply a part-payment', 'A bank transfer comes in from Mehta Interiors. Allocating it to the invoice reduces the outstanding balance.'],
  ['Ledger', 'Trace the balance', 'The customer ledger brings the invoice and receipt together. The closing debit balance is the amount still due.'],
];

function DocumentPreview({ step }) {
  if (step === 0) {
    return <figure className="books-invoice-print">
      <a href="/art/books-tax-invoice.webp" target="_blank" rel="noopener noreferrer" aria-label="Open the full-size CLOR Books invoice in a new tab">
        <img src="/art/books-tax-invoice.webp" width="1480" height="875" loading="lazy" alt="Deccan Hardware invoice INV-0412 for Mehta Interiors. 100 brass hinges, ₹10,000 before GST, ₹11,800 total."/>
      </a>
      <figcaption><span>Invoice from CLOR Books</span><a href="/art/books-tax-invoice.webp" target="_blank" rel="noopener noreferrer">View full size <ArrowUpRight size={15}/></a></figcaption>
    </figure>;
  }
  const rows = [
    [['Invoice amount', total], ['Bank transfer received', sale.paid]],
    [[sale.invoice + ' · Debit', total], [sale.receipt + ' · Credit', sale.paid]],
  ][step - 1];
  return <div className="sale-paper" aria-live="polite">
    <div className="paper-head"><span>Sample transaction</span><span>{step === 1 ? sale.receipt : sale.invoice}</span></div>
    <h3>{['Tax invoice', 'Payment receipt', 'Customer ledger'][step]}</h3>
    <p>{sale.customer}</p>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
      <div className="paper-total"><dt>{['Invoice total', 'Outstanding', 'Closing balance'][step]}</dt><dd>{money(step === 0 ? total : due)}</dd></div>
    </dl>
  </div>;
}

function MonthEndFilm({player, jumpTo}) {
  return <figure className="books-ad">
    <video ref={player} controls muted playsInline preload="metadata" width="1280" height="720"
      poster="/films/books-sale-poster.webp?v=month-end" aria-label="Month-end with CLOR. A business owner checks collections and payroll. A CA reviews client access and a bank receipt.">
      <source src="/films/books-sale.mp4?v=month-end" type="video/mp4"/>
      <track kind="chapters" src="/films/books-sale-chapters.vtt?v=month-end" srcLang="en" label="Month-end with CLOR" default/>
      <a href="/films/books-sale.mp4?v=month-end">Watch the CLOR Books film</a>
    </video>
    <figcaption className="film-chapters">
      <span>Jump to</span>
      <button type="button" onClick={() => jumpTo(3.5)}>Small business <span>0:03</span></button>
      <button type="button" onClick={() => jumpTo(16.6)}>CA firm <span>0:16</span></button>
      <details className="film-notes">
        <summary>Read the walkthrough</summary>
        <p><strong>Small business.</strong> Mehta Interiors still owes ₹6,800 after a part-payment. In Payroll, the owner checks ₹4,43,440 gross pay less ₹21,760 in deductions before approving ₹4,21,680 for 12 people.</p>
        <p><strong>CA firm.</strong> The client chooses the company, apps and end date for accountant access. When reviewing a ₹5,000 receipt, the accountant can compare the allocation, TDS and net amount with the bank statement.</p>
      </details>
    </figcaption>
  </figure>;
}

export default function Landing() {
  const [step, setStep] = useState(0);
  const products = useProducts();
  const dialog = useRef(null);
  const player = useRef(null);
  function jumpTo(seconds) {
    const video = player.current;
    if (!video) return;
    video.currentTime = seconds;
    video.play().catch(() => {});
  }
  function openFilm() {
    dialog.current.showModal();
    player.current.play().catch(() => {});
  }
  return <div className="books-home">
    <section className="showroom-hero">
      <img className="showroom-photo" src="/art/showroom.webp" alt="" fetchPriority="high"/>
      <div className="showroom-copy">
        <Link href="/products/books" className="showroom-product">CLOR Books <ArrowUpRight size={16}/></Link>
        <h1>The shop closes.<br/><em>The books add up.</em></h1>
        <p>Track sales, stock and payments in one place. <Link href="/solutions/accounting-firms">Give your accountant access</Link> when it’s time to close the month.</p>
        <div className="showroom-actions"><Link href={demoFor('books')}>Request a demo <ArrowRight size={17}/></Link><button onClick={openFilm} type="button"><Play size={16}/> Watch the film <small>0:33</small></button></div>
      </div>
    </section>
    <dialog className="overview-cinema" aria-label="Month-end with CLOR" ref={dialog} onClose={()=>player.current.pause()} onClick={e=>{if(e.target===dialog.current) dialog.current.close();}}>
      <div className="cinema-tools"><strong>Month-end with CLOR</strong><button type="button" aria-label="Close film" onClick={()=>dialog.current.close()}><X size={20}/></button></div>
      <MonthEndFilm player={player} jumpTo={jumpTo}/>
    </dialog>
    <nav className="overview-products" aria-label="Explore CLOR products">{['books','people','attendance','payroll'].map(slug=>{
      const product=products.find(p=>p.slug===slug && p.status==='available');
      return product && <Link key={slug} href={'/products/'+slug}><Mark product={product} size={30}/><span><strong>{product.name}</strong><small>{{books:'Sales, stock & accounts',people:'Employee records',attendance:'Shifts & paid days',payroll:'Pay runs & deductions'}[slug]}</small></span><ArrowUpRight size={16}/></Link>;
    })}</nav>
    <section className="sale-walk" id="walkthrough">
      <div className="sale-story"><h2>From the first sale to the last rupee.</h2>
        <div className="sale-switch" role="group" aria-label="Follow the sale">{steps.map(([name], index) => <button key={name} type="button" aria-pressed={index === step} onClick={() => setStep(index)}>{name}</button>)}</div>
        <h3>{steps[step][1]}</h3><p>{steps[step][2]}</p><Link href="/products/books">Explore CLOR Books <ArrowRight size={16}/></Link>
      </div>
      <DocumentPreview key={step} step={step}/>
    </section>
    <section className="practice-spread">
      <header><span>For CA firms</span><h2>Your clients’ books.<br/><em>Your own sign-in.</em></h2><Link href="/solutions/accounting-firms">Explore accountant access <ArrowRight size={17}/></Link></header>
      <dl><div><dt>Company access</dt><dd>Each client chooses the company and apps you can open.</dd></div><div><dt>Review period</dt><dd>Set an end date for the engagement.</dd></div><div><dt>Audit history</dt><dd>Your work is recorded under your own name.</dd></div></dl>
    </section>
    <section className="buyer-guide"><h2>Moving your books to CLOR</h2><div>
      {[
        ['Bring your opening balances','See how the Tally connector and imports fit into a move.','/integrations'],
        ['Connect attendance to payroll','Review paid days and deductions before posting the payroll journal.','/products/payroll'],
        ['Check plans and pricing','Review pricing options or request a quote for your business.','/pricing'],
      ].map(([title,copy,path]) => <Link href={path} key={path}><h3>{title} <ArrowUpRight size={18}/></h3><p>{copy}</p></Link>)}
    </div></section>
    <section className="home-close"><h2>See CLOR with your team.</h2><div className="edition-actions"><Link className="edition-primary" href={demoFor('books')}>Book a Books demo <ArrowRight size={18}/></Link><Link href="/contact">Contact sales <ArrowUpRight size={16}/></Link></div></section>
  </div>;
}
