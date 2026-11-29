/*
 * clor.in home (owner, 29 Nov 2026): centred hero, product bento, pinned hand-off section, slices, closing call.
 * It carries its own floating nav; the site Footer follows it (App.jsx, `ownNav`). DESIGN.md "clor.in" has the rules.
 * Motion is GSAP, loaded after first paint and skipped under reduced motion; the page reads the same without it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, List, X } from '@phosphor-icons/react';
import '@fontsource-variable/geist';
import { Link } from '../router.jsx';
import { Logo } from '../components/Brand.jsx';
import { CONNECTIONS, SITE } from '../site.js';
import { FAQ } from './Home.jsx';
import '../styles/landing.css';

const PRODUCTS = [
  { slug: 'books', name: 'Books', line: 'GST invoicing, accounting and inventory, built for Indian businesses.', img: '/people/books-invoice-980.webp', span: 'tr-cell--hero' },
  { slug: 'payroll', name: 'Payroll', line: 'Salaries with PF, ESI, PT and TDS, payslips, and postings into your books.', img: '/people/payroll-payslip-1120.webp', span: 'tr-cell--wide' },
  { slug: 'people', name: 'People', line: 'Employee records, documents, onboarding and an app for every employee.', img: '/people/people-720.webp', span: '' },
  { slug: 'attendance', name: 'Attendance', line: 'Biometric readers, phone punches with location, shifts, leave and month close.', img: '/people/attendance-720.webp', span: '' },
];

const PROOF = [
  { title: 'Google Cloud, Mumbai', text: 'Each company walled off from every other, in the database itself.', img: '/people/business-workspace-1400.webp' },
  { title: 'Built for Indian rules', text: 'GST, PF, ESI, professional tax and TDS, with the returns and challans.', img: '/people/hero-books-soft-1400.webp' },
  { title: 'Moves from Tally', text: 'Bring masters and opening balances across instead of typing them again.', img: '/people/books-invoice-980.webp' },
  { title: 'Works with the reader at the gate', text: 'ZKTeco, eSSL, Hikvision and Matrix readers send punches straight in.', img: '/people/attendance-reader-1400.webp' },
];

const FLOW_IMG = { people: '/people/people-hr-1400.webp', attendance: '/people/attendance-reader-1400.webp', payroll: '/people/payroll-payslip-1120.webp' };
const NAMES = { people: 'People', attendance: 'Attendance', payroll: 'Payroll', books: 'Books' };

const MARQUEE = ['GST', 'ZKTeco', 'PF', 'eSSL', 'ESI', 'Hikvision', 'Professional tax', 'Matrix', 'TDS', 'Tally'];

const LEDE = 'Most growing companies keep accounts in Tally, attendance in the reader’s software or Excel, salaries in a spreadsheet and staff files in folders. CLOR keeps one list of employees and one set of books, and each product reads from the one before it.';

const LINKS = [
  ['/products', 'Products'],
  ['/solutions/businesses', 'Solutions'],
  ['/pricing', 'Pricing'],
  ['/resources', 'Resources'],
  ['/company/about', 'Company'],
];

export default function Landing() {
  const root = useRef(null);
  const [open, setOpen] = useState(0);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let ctx;
    let dead = false;
    Promise.all([import('gsap'), import('gsap/ScrollTrigger')]).then(([{ gsap }, { ScrollTrigger }]) => {
      if (dead) return;
      gsap.registerPlugin(ScrollTrigger);
      ctx = gsap.context(() => {
        gsap.from('.tr-hero [data-rise]', { y: 28, opacity: 0, duration: 0.9, ease: 'power3.out', stagger: 0.09 });
        gsap.from('.tr-hero-art', { scale: 0.86, opacity: 0, duration: 1.2, ease: 'power3.out', delay: 0.15 });

        /* Scrubbing text reveal: each word comes up from 0.12 to 1 as the paragraph crosses the screen. */
        gsap.fromTo('.tr-lede span', { opacity: 0.12 }, {
          opacity: 1, stagger: 0.06, ease: 'none',
          scrollTrigger: { trigger: '.tr-lede', start: 'top 78%', end: 'bottom 45%', scrub: true },
        });

        /* Images start small, grow in, then dim as they leave. */
        gsap.utils.toArray('.tr-grow').forEach((el) => {
          gsap.fromTo(el, { scale: 0.8, opacity: 0.3 }, { scale: 1, opacity: 1, ease: 'none', scrollTrigger: { trigger: el, start: 'top 92%', end: 'top 45%', scrub: true } });
          gsap.to(el, { opacity: 0.2, ease: 'none', scrollTrigger: { trigger: el, start: 'bottom 30%', end: 'bottom top', scrub: true } });
        });

        /* Pinned split: the statement holds on the left while the three hand-offs scroll past on the right. */
        const mm = gsap.matchMedia();
        mm.add('(min-width: 900px)', () => {
          ScrollTrigger.create({ trigger: '.tr-flow', start: 'top top', end: 'bottom bottom', pin: '.tr-flow-title', pinSpacing: false });
        });

        gsap.from('.tr-bento .tr-cell', { y: 40, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.1, scrollTrigger: { trigger: '.tr-bento', start: 'top 80%' } });
      }, root);
    });
    return () => {
      dead = true;
      ctx?.revert();
    };
  }, []);

  return (
    <div className="tr" ref={root}>
      <div className="tr-ambient" aria-hidden="true" />

      <header className="tr-nav" data-open={menu || undefined}>
        <Logo height={24} className="tr-logo" />
        <nav aria-label="Site" id="tr-links">
          {LINKS.map(([href, name]) => <Link key={href} href={href} onClick={() => setMenu(false)}>{name}</Link>)}
          <a href={SITE.signInUrl} className="tr-nav-phone">Sign in</a>
        </nav>
        <div className="tr-nav-end">
          <a href={SITE.signInUrl}>Sign in</a>
          <Link href={SITE.demoUrl} className="tr-btn tr-btn--light tr-btn--sm">Request a demo</Link>
          <button type="button" className="tr-menu" aria-expanded={menu} aria-controls="tr-links" aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu((v) => !v)}>
            {menu ? <X weight="bold" aria-hidden="true" /> : <List weight="bold" aria-hidden="true" />}
          </button>
        </div>
      </header>

      <section className="tr-hero">
        <div className="tr-hero-copy">
          <h1 data-rise>Accounts, payroll and HR for growing Indian companies.</h1>
          <p data-rise>GST accounting in Books, salaries with PF, ESI, PT and TDS in Payroll, every employee’s record in People, and punches from the gate in Attendance.</p>
          <div className="tr-cta" data-rise>
            <a href={SITE.startUrl} className="tr-btn tr-btn--light">Start free trial <ArrowRight weight="bold" aria-hidden="true" /></a>
            <Link href={SITE.demoUrl} className="tr-btn tr-btn--ghost">Request a demo</Link>
          </div>
        </div>
        <div className="tr-hero-art">
          <img src="/people/business-workspace-1400.webp" alt="" width="1400" height="933" />
        </div>
      </section>

      <div className="tr-marquee" aria-hidden="true">
        <div className="tr-marquee-run">
          {[...MARQUEE, ...MARQUEE].map((w, i) => <span key={i}>{w}</span>)}
        </div>
      </div>

      <section className="tr-sec">
        <h2 className="tr-h2 tr-h2--wide">
          One employee,
          <span className="tr-inline" style={{ backgroundImage: 'url(/people/people-360.webp)' }} aria-hidden="true" />
          typed once. Not in
          <span className="tr-inline" style={{ backgroundImage: 'url(/people/books-360.webp)' }} aria-hidden="true" />
          four places.
        </h2>
        <p className="tr-lede">{LEDE.split(' ').map((w, i) => <span key={i}>{w} </span>)}</p>
      </section>

      <section className="tr-sec">
        <div className="tr-sec-head">
          <h2 className="tr-h2">Choose the products your company needs</h2>
          <p>One sign-in for every product. Add products as you need them.</p>
        </div>
        <div className="tr-bento">
          {PRODUCTS.map((p) => (
            <Link key={p.slug} href={`/products/${p.slug}`} className={`tr-cell ${p.span}`}>
              <img src={p.img} alt="" loading="lazy" />
              <span className="tr-cell-shade" aria-hidden="true" />
              <span className="tr-cell-text">
                <strong>{p.name}</strong>
                <span>{p.line}</span>
              </span>
              <ArrowUpRight className="tr-cell-go" weight="bold" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      <section className="tr-flow">
        <div className="tr-flow-title">
          <h2 className="tr-h2">Attendance feeds Payroll. Payroll posts to Books.</h2>
          <Link href="/products" className="tr-btn tr-btn--ghost">See all products</Link>
        </div>
        <div className="tr-flow-list">
          {CONNECTIONS.map((c) => (
            <article key={c.from} className="tr-flow-card">
              <div className="tr-flow-img"><img className="tr-grow" src={FLOW_IMG[c.from]} alt="" loading="lazy" /></div>
              <h3>{NAMES[c.from]} to {NAMES[c.to]}</h3>
              <p>{c.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="tr-sec">
        <div className="tr-acc">
          {PROOF.map((p, i) => (
            <button key={p.title} type="button" className="tr-slice" aria-expanded={open === i} onMouseEnter={() => setOpen(i)} onFocus={() => setOpen(i)} onClick={() => setOpen(i)}>
              <img src={p.img} alt="" loading="lazy" />
              <span className="tr-cell-shade" aria-hidden="true" />
              <span className="tr-slice-text">
                <strong>{p.title}</strong>
                <span>{p.text}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="tr-sec tr-faq">
        <h2 className="tr-h2">Questions people ask</h2>
        <dl>
          {FAQ.map(([q, a]) => (
            <div key={q}>
              <dt>{q}</dt>
              <dd>{a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="tr-end">
        <h2>Try CLOR with your own company</h2>
        <p>No card needed. Choose the products you need and add the rest later.</p>
        <div className="tr-cta tr-cta--center">
          <a href={SITE.startUrl} className="tr-btn tr-btn--light tr-btn--xl">Start free trial <ArrowRight weight="bold" aria-hidden="true" /></a>
          <Link href={SITE.demoUrl} className="tr-btn tr-btn--ghost tr-btn--xl">Request a demo</Link>
        </div>
      </section>

    </div>
  );
}
