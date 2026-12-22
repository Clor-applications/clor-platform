import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, LifeBuoy, Search } from 'lucide-react';

import { CallerExample, ClientHandover } from './ClientHandover';
import { CopyHandover } from './IncidentBrief';
import { PageHead } from './kit';
import { guideForRole, knowledgeArticles, knowledgeHref, suggestedGuides } from './knowledgeArticles';
import './knowledge.css';

const categories = [
  ['all', 'All articles'], ['troubleshooting', 'Troubleshooting'], ['platform', 'Platform guides'],
];

function ConsoleLink({ href, go, className, children, current }) {
  return <a href={href} className={className} aria-current={current ? 'page' : undefined} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }}>{children}</a>;
}

function Article({ article, go }) {
  const title = useRef(null);
  useEffect(() => { title.current?.focus(); }, [article.id]);
  const related = article.related.map((id) => knowledgeArticles.find((entry) => entry.id === id));
  return (
    <article className="con-knowledge-article">
      <ConsoleLink href={knowledgeHref()} go={go} className="con-link con-knowledge-back"><ArrowLeft size={15} aria-hidden="true" /> All articles</ConsoleLink>
      <p className="con-knowledge-category">{article.category} · {article.area}</p>
      <h2 ref={title} tabIndex={-1}>{article.title}</h2>
      <p className="con-lede">{article.summary}</p>
      {article.note && <h3 className="con-knowledge-role">What you can do as a Viewer</h3>}
      <ol className="con-knowledge-steps">
        {article.steps.map(([heading, detail], index) => <li key={heading}>
          <span aria-hidden="true">{index + 1}</span><div>
            <h3>{heading}</h3><p>{detail}</p>
            {index === 0 && <CallerExample question={article.question} />}
          </div>
        </li>)}
      </ol>
      {article.verify ? <section className="con-knowledge-verify" aria-labelledby="knowledge-verify-title">
        <h3 id="knowledge-verify-title">How to verify</h3><p>{article.verify}</p>
      </section> : null}
      {article.note && <div className="con-handover">
        <details>
          <summary>Prepare a private handover</summary>
          <p>Copying sends nothing. Use the existing staff case. Leave out client records, names and sign-in codes.</p>
          <CopyHandover brief={article.note} />
        </details>
      </div>}
      {article.question && <ClientHandover question={article.question} />}
      <div className="con-knowledge-actions">{article.links.map(([label, href]) => (
        <ConsoleLink key={href} href={href} go={go} className="ui-btn ui-btn-secondary">{label}<ArrowRight size={15} aria-hidden="true" /></ConsoleLink>
      ))}</div>
      <section className="con-knowledge-related" aria-labelledby="knowledge-related-title">
        <h3 id="knowledge-related-title">Related articles</h3>
        <ul>{related.map((entry) => <li key={entry.id}><ConsoleLink href={knowledgeHref(entry.id)} go={go} className="con-link">{entry.title}</ConsoleLink></li>)}</ul>
      </section>
    </article>
  );
}

export default function Knowledge({ go, me, initialQuery = '' }) {
  const params = new URLSearchParams(window.location.search);
  const selected = params.get('guide');
  const articles = knowledgeArticles.map(entry => guideForRole(entry, me?.role));
  const article = articles.find(({ id }) => id === selected);
  const previous = useRef(null);
  const search = useRef(null);
  useEffect(() => {
    if (!selected && previous.current) search.current?.focus();
    previous.current = selected;
  }, [selected]);
  return (
    <div className="con-explore con-knowledge">
      <PageHead title="Knowledge base" titleClassName="con-display-title" />
      {article ? <Article key={article.id} article={article} go={go} /> : <Browse articles={articles} search={search} go={go} initialQuery={initialQuery} params={params} />}
    </div>
  );
}

function Browse({ articles, search, go, initialQuery, params }) {
  const [query, setQuery] = useState(initialQuery);
  const category = categories.find(([id]) => id === params.get('section')) || categories[0];
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const suggestions = suggestedGuides(query);
  const visible = articles.filter((item) => {
    if (suggestions.includes('client-privacy')) return item.question?.urgent;
    if (category[0] !== 'all' && item.category !== category[1]) return false;
    if (suggestions.includes(item.id)) return true;
    const searchable = [item.title, item.area, item.category, item.summary, item.keywords, ...item.steps.flat()].join(' ').toLowerCase();
    return terms.every((term) => searchable.includes(term));
  });

  return (
    <>
      {params.has('guide') ? <p className="con-notice" role="status">This article is unavailable. Browse the current guides below.</p> : null}
      <div className="con-knowledge-search" role="search" aria-label="Search the knowledge base">
        <label htmlFor="knowledge-search">Search articles</label>
        <div><Search size={17} aria-hidden="true" /><input ref={search} id="knowledge-search" type="search" autoComplete="off" spellCheck={false}
          aria-describedby="knowledge-hint" maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try sign-in, invoice, or payroll" /></div>
        <span className="con-quiet" id="knowledge-hint">Leave out names, codes and payment details.</span>
      </div>
      <nav className="con-knowledge-filters" aria-label="Article categories">
        {categories.map(([id, label]) => <ConsoleLink key={id} href={id === 'all' ? '/knowledge' : `/knowledge?section=${id}`} current={id === category[0]} go={go}>{label}</ConsoleLink>)}
      </nav>
      <p className="con-quiet con-knowledge-count" role="status">{visible.length === 1 ? '1 article' : `${visible.length} articles`}</p>
      {visible.length ? <ul className="con-knowledge-grid">
        {visible.map((item) => <li key={item.id}>
          <ConsoleLink className="con-knowledge-card" href={knowledgeHref(item.id)} go={go}>
            <span className="con-knowledge-card-top"><span className="con-explore-icon" data-guide-tone={item.category}>
              {item.category === 'Troubleshooting' ? <LifeBuoy size={18} aria-hidden="true" /> : <BookOpen size={18} aria-hidden="true" />}
            </span><span>{item.area}</span><ArrowRight size={16} aria-hidden="true" /></span>
            <strong>{item.title}</strong><span>{item.summary}</span>
          </ConsoleLink>
        </li>)}
      </ul> : <p className="con-knowledge-empty">No articles match. Try a shorter phrase or <ConsoleLink href="/control?task=operations" go={go} className="con-link">choose a client question</ConsoleLink>.</p>}
    </>
  );
}
