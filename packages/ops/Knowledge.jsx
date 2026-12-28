import React, { useState } from 'react';
import { articles, findArticle, guides } from '../platform/clorKnowledge';
import { Panel } from '../../apps/admin/src/screens/wsKit';

export function Reference({ article }) {
  const source = 'https://clor.in' + article.path;
  return <div className="grid gap-2 py-2" role="region" aria-label="CLOR reference">
    <strong>{article.title}</strong>
    <p>{article.text}</p>
    {guides[article.title] && <p className="ws-card-blurb"><strong>Ask next</strong> · {guides[article.title][0]}</p>}
    <a className="ws-name-link" href={source} target="_blank" rel="noopener noreferrer">Source · clor.in{article.path}</a>
  </div>;
}

export function Knowledge() {
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const match = words && findArticle(words);
  const options = articles.filter(a => !words || a === match || a.title.toLowerCase().includes(words));
  return <Panel title="CLOR knowledge base">
    <div className="grid gap-3">
      <p className="ws-card-blurb">Check product questions, sales objections and setup issues against the public guides used by Ask CLOR. Search stays in this browser. Leave customer details out.</p>
      <div className="flex gap-2">
        <input type="search" aria-label="Search CLOR knowledge" className="ui-input flex-1 min-w-0"
          placeholder="Can we keep Tally while we move?" autoComplete="off" maxLength={300}
          value={query} onChange={e => setQuery(e.target.value)} />
        <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={!query} onClick={() => setQuery('')}>Clear</button>
      </div>
      <div aria-live="polite">
        {match ? <Reference article={match} /> : words && !options.length ?
          <p>No verified answer found. Check the product guide or refer the question to the team.</p> : null}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Knowledge topics">
        {options.filter(a => a !== match).map(a => <button type="button" key={a.title}
          className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setQuery(a.title)}>{a.title}</button>)}
      </div>
    </div>
  </Panel>;
}
