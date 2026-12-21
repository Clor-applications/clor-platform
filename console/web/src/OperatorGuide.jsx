import React, { useState } from 'react';
import { ArrowRight, BookOpen, ChevronDown, Search } from 'lucide-react';
import { guides, roleNotes, terms } from './operatorGuides';
import './operator-guide.css';

export default function OperatorGuide({ current, screens, role, go }) {
  const guide = guides[current.path];
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = value => {
    const tokens = value.toLowerCase().split(/[^a-z0-9]+/);
    return words.every(word => word.length < 3 ? tokens.includes(word) : value.toLowerCase().includes(word));
  };
  const items = screens.filter(({ path, label }) => {
    const { goal, purpose, steps, verify, help } = guides[path];
    return matches([label, goal, purpose, ...steps, verify, help].join(' '));
  });
  const definitions = terms.filter(entry => matches(entry.join(' ')));
  return <details className="con-guide">
    <summary>
      <BookOpen size={17} aria-hidden="true" />
      <span><strong>{guide.goal}</strong><span>How to use this page</span></span>
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    <div className="con-guide-body">
      <div>
        <p>{guide.purpose}</p>
        <ol>{guide.steps.map(step => <li key={step}>{step}</li>)}</ol>
        <h3>How to check the result</h3><p>{guide.verify}</p>
        <h3>When to ask for help</h3><p>{guide.help}</p>
      </div>
      <div>
        <h3>Your access</h3><p>{roleNotes[role] || roleNotes.VIEWER}</p>
        <label htmlFor="con-find-task">Find a task or explain a word</label>
        <div className="con-guide-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" id="con-find-task" className="con-input" placeholder="Try “invoice”, “alarm” or “API”" maxLength={100}
            value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        {query.trim() && <p role="status">{items.length + definitions.length
          ? `${items.length} matching ${items.length === 1 ? 'page' : 'pages'} · ${definitions.length} ${definitions.length === 1 ? 'definition' : 'definitions'}`
          : 'No matches. Try a shorter phrase or ask the person on duty.'}</p>}
        <div className="con-guide-results">
          {definitions.length > 0 && <details key={query.trim() ? 'search' : 'all'} open={Boolean(query.trim())}>
            <summary>Common words explained</summary>
            <dl>{definitions.map(([term, meaning]) => <div key={term}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl>
          </details>}
          {items.map(({ path, label }) => path === current.path
            ? <p className="con-quiet" key={path}>{label} · current page</p>
            : <a key={path} href={path} onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              go(path);
            }}><span>{guides[path].goal}<small>{label}</small></span><ArrowRight size={16} aria-hidden="true" /></a>)}
        </div>
      </div>
    </div>
  </details>;
}
