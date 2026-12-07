import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Link } from '../router.jsx';
import { CONNECTIONS, productBySlug } from '../site.js';
import { useProducts } from '../catalogue.js';
import { PRODUCT_CONTENT } from '../content.js';
import { Mark, ProductName, Status } from '../components/Brand.jsx';
import WorkStage from '../components/WorkStage.jsx';
import { BrandMotion, workStories } from '../components/MotionGraphics.jsx';
import { AccessRules, FeatureTour, FixStory, FlowLine } from '../components/ProductStory.jsx';
import WorkCards, { CARD_ACCENT } from '../components/WorkCards.jsx';
import { AccountActions, Closing, Faq } from '../components/Blocks.jsx';
import { Head } from '../components/Sections.jsx';

/*
 * Each product's page: what it is, a screen drawn with sample data, what it
 * fixes, what is in it, a working day in it, and how it joins the other
 * products. The demo request carries the product (?app=), so the contact
 * page names it in the message.
 */

function BooksHero() {
  return (
    <section className="books-product-hero" aria-labelledby="books-heading">
      <div className="books-product-copy">
        <p className="fx-eyebrow"><ProductName name="Books" /></p>
        <h1 id="books-heading">What’s been paid, <em>and what’s still owed?</em></h1>
        <p>Raise GST invoices, match payments and track stock. See how a part-payment changes the balance on a customer’s account.</p>
        <dl className="books-review-amounts" aria-label="Sample customer balance">
          <div><dt>Invoiced</dt><dd>₹11,800</dd></div>
          <div><dt>Received</dt><dd>₹5,000</dd></div>
          <div><dt>Outstanding</dt><dd>₹6,800</dd></div>
        </dl>
        <AccountActions product="books" />
        <Link className="books-existing" href="/solutions/accounting-firms">Review books for a client →</Link>
      </div>
      <figure className="books-product-proof motion-scene">
        <a className="books-invoice-link" href="/art/books-tax-invoice.webp" target="_blank" rel="noopener noreferrer" aria-label="Open full-size invoice INV-0412 in a new tab">
          <img src="/art/books-tax-invoice.webp" width="1480" height="875" alt="Deccan Hardware tax invoice for Mehta Interiors, totalling ₹11,800"/>
        </a>
        <figcaption><span>Mehta Interiors · INV-0412</span><a href="/art/books-tax-invoice.webp" target="_blank" rel="noopener noreferrer">View invoice <ArrowUpRight size={15}/></a></figcaption>
      </figure>
    </section>
  );
}

function Hero({ p, c, soon }) {
  const story = workStories[p.slug];
  return (
    <section className="hero p-hero" aria-labelledby="p-title">
      <div className={`wrap${story ? ' p-hero-grid' : ''}`}>
        <div className="hero-copy">
          <p className="fx-eyebrow"><ProductName name={p.name} /></p>
          <h1 id="p-title" className="h-hero">
            {c.title || p.name}
          </h1>
          {soon ? <Status product={p} /> : null}
          <p className="lede">
            {c.intro}
          </p>
          {soon ? (
            <div className="actions">
              <Link className="btn btn--primary btn--lg" href={`/contact?about=${p.slug}`}>Tell me when it’s ready</Link>
              <Link className="btn btn--text" href="/products">See what’s available now</Link>
            </div>
          ) : <AccountActions product={p.slug} />}
        </div>
        {story ? (
          <div key={p.slug} className="nx-p-cards">
            <WorkCards product={p} name={p.name} steps={story.steps} accent={CARD_ACCENT[p.slug]} loop />
          </div>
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
            {(c.planned || c.features.map(([feature]) => feature)).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}

/* The product's colour on a light page. */
const PAGE_ACCENT = { books: '#3f6ae0', people: '#b23fc8', attendance: '#c7741a', payroll: '#1787b8' };

export default function Product({ slug }) {
  const p = useProducts().find((product) => product.slug === slug);
  if (!p) return <section className="section"><div className="wrap stack">
    <h1 className="h-hero">This product is unavailable.</h1>
    <Link className="text-link" href="/products">Browse CLOR products</Link>
  </div></section>;
  const c = PRODUCT_CONTENT[slug];
  if (p.status !== 'available') return <SoonPage p={p} c={c} />;
  const tone = { '--nx-accent': PAGE_ACCENT[slug] };
  const links = CONNECTIONS.filter((x) => x.from === slug || x.to === slug);
  return (
    <>
      {slug === 'books' ? <BooksHero/> : <Hero p={p} c={c} />}

      {slug !== 'books' && <nav className="product-chapters" aria-label="Product sections">
        <a href="#fixes-title">What it fixes</a><a href="#inside-title">Features</a><a href="#flow-title">Workflow</a><a href="#roles-title">Access</a>
      </nav>}
      <section className="section nx-sec" style={tone} aria-labelledby="fixes-title">
        <div className="wrap">
          <Head id="fixes-title" eyebrow="Why teams switch" title="What it fixes" />
          <FixStory problems={c.problems} name={p.name} slug={slug} />
        </div>
      </section>

      <section className="section nx-sec" style={tone} aria-labelledby="inside-title">
        <div className="wrap">
          <Head id="inside-title" eyebrow="Features" title={`What’s in ${p.name}`} />
          <FeatureTour features={c.features} slug={slug} />
        </div>
      </section>

      <section className="section nx-sec" style={tone} aria-labelledby="flow-title">
        <div className="wrap">
          <Head id="flow-title" eyebrow="How the work goes" title={c.workflow.title} />
          <FlowLine steps={c.workflow.steps} />
        </div>
      </section>

      {links.length ? (
        <section className="section nx-sec" style={tone} aria-labelledby="links-title">
          <div className="wrap">
            <Head id="links-title" eyebrow="Connections" title={`${p.name} and the other CLOR products`} intro={`${p.name} works on its own. When you use the others too, these links work for you.`} />
            <ul className="links">
              {links.map((x) => {
                const other = productBySlug(x.from === slug ? x.to : x.from);
                return (
                  <li key={x.from + x.to}>
                    <span className="links-pair">
                      <Mark product={productBySlug(x.from)} size={44} />
                      <span className="links-wire" aria-hidden="true" />
                      <Mark product={productBySlug(x.to)} size={44} />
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

      <section className="section nx-sec" style={tone} aria-labelledby="roles-title">
        <div className="wrap">
          <Head id="roles-title" eyebrow="Access" title="Who sees what" />
          <AccessRules text={c.roles} slug={slug}>
            <Link className="text-link" href="/security">
              How CLOR keeps your data safe
            </Link>
          </AccessRules>
        </div>
      </section>

      <section className="section nx-sec" style={tone}>
        <div className="wrap">
          <Faq items={c.faq} />
        </div>
      </section>

      <Closing product={slug} title={`See ${p.name} doing work like yours.`} text={`Tell us how you handle this today and we will walk you through the same month in CLOR ${p.name}.`} />
    </>
  );
}

export function Products() {
  const products = useProducts();
  const [category, setCategory] = useState('All products');
  const visible = products.filter(p => category === 'All products' || category === p.category);
  return <section className="directory">
    <header className="motion-directory-head"><h1>Choose the products your team runs on.</h1><p>Each CLOR product has its own subscription. Start with one and add others when you need them.</p><BrandMotion /></header>
    <div className="directory-filters" role="group" aria-label="Product category">
      {['All products', ...new Set(products.map(p => p.category))].map(name =>
        <button type="button" key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>)}
    </div>
    <div className="directory-grid">{visible.map(p => <Link key={p.slug} href={'/products/'+p.slug}>
      {p.status === 'available' ? <div className="directory-picture"><WorkStage slug={p.slug} steps={workStories[p.slug].steps} /></div> : <div className="directory-planned"><Mark product={p} size={52}/></div>}
      <div className="directory-body"><Status product={p}/><h2><ProductName name={p.name}/><ArrowUpRight size={20}/></h2><p>{p.line}</p></div>
    </Link>)}</div>
  </section>;
}
