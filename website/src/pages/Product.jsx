import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Link } from '../router.jsx';
import { CONNECTIONS, SITE, demoFor, productBySlug } from '../site.js';
import { useProducts } from '../catalogue.js';
import { PRODUCT_CONTENT } from '../content.js';
import { Mark, ProductName, Status } from '../components/Brand.jsx';
import { Closing, Faq, Steps } from '../components/Blocks.jsx';
import { Head } from '../components/Sections.jsx';

/*
 * Each product's page: what it is, a screen drawn with sample data, what it
 * fixes, what is in it, a working day in it, and how it joins the other
 * products. The demo request carries the product (?app=), so the contact
 * page names it in the message.
 */

/* Each product's hero photo: a person at work with that product's real screen on the device. */
const PHOTOS = {
  books: { src: ['/people/books-invoice-560.webp', '/people/books-invoice-980.webp'], w: [560, 980], h: 620, alt: 'A tax invoice in CLOR Books on a laptop, with sample data', cut: true },
  people: { src: ['/people/people-hr-700.webp', '/people/people-hr-1400.webp'], w: [700, 1400], h: 788, alt: 'An HR manager looking at an employee’s profile in CLOR People' },
  payroll: { src: ['/people/payroll-payslip-560.webp', '/people/payroll-payslip-1120.webp'], w: [560, 1120], h: 1400, alt: 'An employee reading her October payslip from CLOR Payroll on her phone', tall: true },
  attendance: { src: ['/people/attendance-reader-700.webp', '/people/attendance-reader-1400.webp'], w: [700, 1400], h: 1050, alt: 'An employee punching in on a biometric reader showing CLOR Attendance' },
  projects: { src: ['/people/projects-360.webp', '/people/projects-720.webp'], w: [454, 909], h: 720, alt: 'Two colleagues planning project work at a desk' },
  timesheet: { src: ['/people/timesheet-360.webp', '/people/timesheet-720.webp'], w: [372, 744], h: 720, alt: 'A consultant logging time at his laptop' },
};

function BooksHero() {
  return (
    <section className="books-product-hero" aria-labelledby="books-heading">
      <div className="books-product-copy">
        <h1 id="books-heading">What’s been paid, <em>and what’s still owed?</em></h1>
        <p>Follow a sale from invoice to payment. See exactly how much your customer still owes.</p>
        <dl className="books-review-amounts" aria-label="Sample customer balance">
          <div><dt>Invoiced</dt><dd>₹11,800</dd></div>
          <div><dt>Received</dt><dd>₹5,000</dd></div>
          <div><dt>Outstanding</dt><dd>₹6,800</dd></div>
        </dl>
        <div className="books-product-actions">
          <Link href={demoFor('books')}>Request a demo</Link>
          <a href={SITE.startUrl+'?app=books'}>Start free trial <ArrowUpRight size={16}/></a>
        </div>
        <Link className="books-existing" href="/solutions/accounting-firms">Review books for a client →</Link>{' · '}
        <a className="books-existing" href={SITE.appHomeFor('books')}>Sign in to Books</a>
      </div>
      <figure className="books-product-proof">
        <img className="books-client-photo" src="/art/showroom.webp" width="1280" height="720" alt="A hardware shop owner handing a purchase to a customer"/>
        <a className="books-invoice-link" href="/art/books-tax-invoice.webp" target="_blank" rel="noopener noreferrer" aria-label="Open full-size invoice INV-0412 in a new tab">
          <img src="/art/books-tax-invoice.webp" width="1480" height="875" alt="Deccan Hardware tax invoice for Mehta Interiors, totalling ₹11,800"/>
        </a>
        <figcaption><span>Mehta Interiors · INV-0412</span><a href="/art/books-tax-invoice.webp" target="_blank" rel="noopener noreferrer">View invoice <ArrowUpRight size={15}/></a></figcaption>
      </figure>
    </section>
  );
}

function Hero({ p, c, soon }) {
  const ph = PHOTOS[p.slug];
  return (
    <section className="hero p-hero" aria-labelledby="p-title">
      <div className={`wrap${ph ? ' p-hero-grid' : ''}`}>
        <div className="hero-copy">
          <p className="fx-eyebrow"><ProductName name={p.name} /></p>
          <h1 id="p-title" className="h-hero">
            {c.title || p.name}
          </h1>
          {soon ? <Status product={p} /> : null}
          <p className="lede">
            {c.intro}
          </p>
          <div className="actions">
            {soon ? (
              <Link className="btn btn--primary btn--lg" href={`/contact?about=${p.slug}`}>
                Tell me when it’s ready
              </Link>
            ) : (
              <>
                <Link className="btn btn--primary btn--lg" href={demoFor(p.slug)}>
                  Request a demo
                </Link>
                <a className="btn btn--trial btn--lg" href={`${SITE.startUrl}?app=${p.slug}`}>
                  Start free trial
                </a>
              </>
            )}
            <Link className="btn btn--text" href="/products">
              {soon ? 'See what’s available now' : 'See all products'}
            </Link>
          </div>
          {soon ? null : (
            <p className="p-signin">
              Already using CLOR {p.name}?{' '}
              <a href={SITE.appHomeFor(p.slug)}>Sign in at {SITE.appHomeFor(p.slug).replace(/^https?:\/\//, '')}</a>
            </p>
          )}
        </div>
        {ph ? (
          <figure className={`p-photo${ph.cut ? ' p-photo--cut' : ''}${ph.tall ? ' p-photo--tall' : ''}`}>
            <img
              src={ph.src[1]}
              srcSet={`${ph.src[0]} ${ph.w[0]}w, ${ph.src[1]} ${ph.w[1]}w`}
              sizes="(max-width: 900px) 100vw, 560px"
              width={ph.w[1]}
              height={ph.h || undefined}
              fetchPriority="high"
              alt={ph.alt}
            />
          </figure>
        ) : null}
      </div>
    </section>
  );
}

function SoonPage({ p, c }) {
  return (
    <>
      <Hero p={p} c={c} soon />
      <section className="section" aria-labelledby="plan-title">
        <div className="wrap split">
          <Head id="plan-title" eyebrow="Coming soon" title="What we are building" intro="This is the direction, and it may change before release." />
          <ul className="facts-list">
            {c.planned.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      </section>
      <Closing title="Use the products that are ready today." text={`Books, Payroll, People and Attendance share one sign-in and one list of employees. ${p.name} joins them when it is ready.`}>
        <Link href="/products">See all products</Link>
      </Closing>
    </>
  );
}

export default function Product({ slug }) {
  const p = productBySlug(slug);
  const c = PRODUCT_CONTENT[slug];
  if (p.status !== 'available') return <SoonPage p={p} c={c} />;
  const links = CONNECTIONS.filter((x) => x.from === slug || x.to === slug);
  return (
    <>
      {slug === 'books' ? <BooksHero/> : <Hero p={p} c={c} />}

      {slug !== 'books' && <nav className="product-chapters" aria-label="Product sections">
        <a href="#fixes-title">What it fixes</a><a href="#inside-title">Features</a><a href="#flow-title">Workflow</a><a href="#roles-title">Access</a>
      </nav>}
      <section className="section" aria-labelledby="fixes-title">
        <div className="wrap">
          <Head id="fixes-title" eyebrow="Why teams switch" title="What it fixes" />
          <ul className="groups">
            {c.problems.map(([prob, fix]) => (
              <li key={prob} className="fix">
                <p className="fix-label">Before</p>
                <h3 className="h-3">{prob}</h3>
                <p className="fix-label fix-label--now">With <ProductName name={p.name} /></p>
                <p className="body">{fix}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" aria-labelledby="inside-title">
        <div className="wrap">
          <Head id="inside-title" eyebrow="Features" title={`What’s in ${p.name}`} />
          <dl className="p-features">
            {c.features.map(([k, v]) => (
              <div key={k} className="p-feature">
                <dt className="h-3">{k}</dt>
                <dd className="body">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="section" aria-labelledby="flow-title">
        <div className="wrap split">
          <Head id="flow-title" eyebrow="How the work goes" title={c.workflow.title} />
          <Steps steps={c.workflow.steps} />
        </div>
      </section>

      {links.length ? (
        <section className="section" aria-labelledby="links-title">
          <div className="wrap split">
            <Head id="links-title" eyebrow="Connections" title={`${p.name} and the other CLOR products`} intro={`${p.name} works on its own. When you use the others too, these links work for you.`} />
            <ul className="links">
              {links.map((x) => {
                const other = productBySlug(x.from === slug ? x.to : x.from);
                return (
                  <li key={x.from + x.to}>
                    <span className="links-pair">
                      <Mark product={productBySlug(x.from)} size={26} />
                      <span className="links-wire" aria-hidden="true" />
                      <Mark product={productBySlug(x.to)} size={26} />
                    </span>
                    <p className="body">{x.text}</p>
                    <Link className="text-link" href={`/products/${other.slug}`}>
                      CLOR&nbsp;{other.name}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      ) : null}

      <section className="section" aria-labelledby="roles-title">
        <div className="wrap split">
          <Head id="roles-title" eyebrow="Access" title="Who sees what" />
          <div className="stack">
            <p className="lede">{c.roles}</p>
            <Link className="text-link" href="/security">
              How CLOR keeps your data safe
            </Link>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <Faq items={c.faq} />
        </div>
      </section>

      <Closing demoHref={demoFor(slug)} title={`See ${p.name} doing work like yours.`} text={`Tell us how you handle this today and we will walk you through the same month in CLOR ${p.name}.`} />
    </>
  );
}

export function Products() {
  const products = useProducts();
  const [category, setCategory] = useState('All products');
  const visible = products.filter(p => category === 'All products' || category === p.category);
  return <section className="directory">
    <header><h1>Product directory</h1><p>Find the right software for your team.</p></header>
    <div className="directory-filters" role="group" aria-label="Product category">
      {['All products', ...new Set(products.map(p => p.category))].map(name =>
        <button type="button" key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>)}
    </div>
    <div className="directory-grid">{visible.map(p => <Link key={p.slug} href={'/products/'+p.slug}>
      {p.status === 'available' ? <div className="directory-picture"><img src={PHOTOS[p.slug].src[0]} alt="" loading="lazy"/></div> : <div className="directory-planned"><Mark product={p} size={52}/></div>}
      <div className="directory-body"><Status product={p}/><h2><ProductName name={p.name}/><ArrowUpRight size={20}/></h2><p>{p.line}</p></div>
    </Link>)}</div>
  </section>;
}
