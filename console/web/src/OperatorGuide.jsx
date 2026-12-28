import React, { useRef, useState } from 'react';
import { ArrowRight, BookOpen, ChevronDown, Search } from 'lucide-react';
import { CallerExample, ClientHandover } from './ClientHandover';
import { clientHelpHref } from './clientQuestions';
import { guides, roleNotes, terms } from './operatorGuides';
import { operatorQuestions } from './operatorQuestions';
import './operator-guide.css';

export default function OperatorGuide({ current, screens, role, go }) {
  const guide = guides[current.path];
  const currentRole = Object.hasOwn(roleNotes, role) ? role : 'VIEWER';
  const accessFor = ({ access }) => typeof access === 'string' ? access : access[currentRole];
  const summary = useRef(null);
  const search = useRef(null);
  const closeGuide = () => {
    summary.current.closest('details').open = false;
    setQuery('');
    summary.current.focus();
  };
  const escape = event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.open) return;
    event.preventDefault();
    if (event.target === search.current && query) setQuery('');
    else closeGuide();
  };
  const [query, setQuery] = useState('');
  const answers = operatorQuestions(query, screens);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = value => {
    const tokens = value.toLowerCase().split(/[^a-z0-9]+/);
    return words.every(word => word.length < 3 ? tokens.includes(word) : value.toLowerCase().includes(word));
  };
  const items = screens.filter(({ path, label }) => {
    const { goal, purpose, steps, verify, help } = guides[path];
    return matches([label, goal, purpose, ...steps, verify, help, accessFor(guides[path]), guides[path].impact].join(' '));
  });
  const definitions = terms.filter(entry => matches(entry.join(' ')));
  const follow = path => event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.currentTarget.closest('.con-guide').open = false;
    setQuery('');
    go(path);
  };
  return <details className="con-guide" onKeyDown={escape} onToggle={event => {
    if (event.target === event.currentTarget && !event.currentTarget.open) setQuery('');
  }}>
    <summary ref={summary}>
      <BookOpen size={17} aria-hidden="true" />
      <span><strong>{guide.goal}</strong><span>How to use this page</span></span>
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    <div className="con-guide-body">
      <div>
        <p>{guide.purpose}</p>
        <button type="button" className="ui-btn ui-btn-secondary con-guide-jump" onClick={() => {
          search.current.focus();
          search.current.scrollIntoView?.({ block: 'center' });
        }}><Search size={16} aria-hidden="true" /> Find an answer</button>
        <ol>{guide.steps.map(step => <li key={step}>{step}</li>)}</ol>
        <h3>How to check the result</h3><p>{guide.verify}</p>
        <h3>When to ask for help</h3><p>{guide.help}</p>
      </div>
      <div>
        <h3>What you can do here</h3><p>{accessFor(guide)}</p>
        <h3>How this affects clients</h3><p>{guide.impact}</p>
        <details className="con-guide-role">
          <summary>About your {currentRole[0] + currentRole.slice(1).toLowerCase()} role</summary>
          <p>{roleNotes[currentRole]}</p>
        </details>
        <label htmlFor="con-find-task">Find a task or explain a word</label>
        <div className="con-guide-search">
          <Search size={16} aria-hidden="true" />
          <input ref={search} type="search" id="con-find-task" className="con-input" placeholder="Try “payment missing” or “API”" maxLength={100}
            autoComplete="off" spellCheck={false} aria-describedby="con-search-hint"
            value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <p id="con-search-hint" className="con-quiet">Use a few words. Leave out names, codes and private details.</p>
        {query.trim() && <p role="status">{items.length + definitions.length + answers.length
          ? [answers.length && `${answers.length} suggested ${answers.length === 1 ? 'answer' : 'answers'}`,
            items.length && `${items.length} matching ${items.length === 1 ? 'page' : 'pages'}`,
            definitions.length && `${definitions.length} ${definitions.length === 1 ? 'definition' : 'definitions'}`].filter(Boolean).join(' · ')
          : 'No matches. Try a shorter phrase or ask the person on duty.'}</p>}
        {answers.length > 0 && <details className="con-questions" key={query.trim() ? `search-${query.trim()}` : 'browse'} open={Boolean(query.trim())}>
          <summary>Common questions<ChevronDown size={16} aria-hidden="true" /></summary>
          {answers.map(({ title, first, contact, verify, path, href = path, ...handover }) => (
            <details key={handover.id || title} open={Boolean(query.trim()) && (answers.length === 1 || (handover.team && answers[0].id === handover.id))}>
              <summary>{title}<ChevronDown size={16} aria-hidden="true" /></summary>
              <dl>
                <dt>Check first</dt><dd>{first}<CallerExample question={handover} /></dd>
                <dt>Who can help</dt><dd>{contact}</dd>
                <dt>Before you finish</dt><dd>{verify}</dd>
              </dl>
              {handover.team && <ClientHandover question={handover} />}
              {['client-ticket', 'client-check'].includes(handover.id) && screens.some(s => s.path === '/monitoring') &&
                <a href="/monitoring?focus=ticket" onClick={event => {
                  follow('/monitoring?focus=ticket')(event);
                  if (event.defaultPrevented) document.getElementById('monitor-ticket')?.focus();
                }}>Find by ticket<ArrowRight size={16} aria-hidden="true" /></a>}
              {handover.team && screens.some(s => s.path === '/control') &&
                <a href={clientHelpHref(handover)} onClick={follow(clientHelpHref(handover))}>Find Ops shortcuts<ArrowRight size={16} aria-hidden="true" /></a>}
              {(!handover.team || path !== '/control') && (current.path === path && (href === path || href === window.location.pathname + window.location.search) ? <p className="con-quiet">You’re on the right page. Close the guide to continue.</p> :
                <a href={href} onClick={follow(href)}>Open {screens.find(screen => screen.path === path).label}<ArrowRight size={16} aria-hidden="true" /></a>)}
            </details>
          ))}
        </details>}
        <div role="group" className="con-guide-results" aria-label="Guide pages and definitions">
          {definitions.length > 0 && <details key={query.trim() ? 'search' : 'all'} open={Boolean(query.trim())}>
            <summary>Common words explained</summary>
            <dl>{definitions.map(([term, meaning]) => <div key={term}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl>
          </details>}
          {items.map(({ path, label }) => path === current.path
            ? <p className="con-quiet" key={path}>{label} · current page</p>
            : <a key={path} href={path} onClick={follow(path)}><span>{guides[path].goal}<small>{label}</small></span><ArrowRight size={16} aria-hidden="true" /></a>)}
        </div>
        <button type="button" className="ui-btn ui-btn-secondary con-guide-close" onClick={closeGuide}>Close guide</button>
      </div>
    </div>
  </details>;
}
