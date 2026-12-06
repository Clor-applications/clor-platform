import React, { useState } from 'react';
import { ArrowLeftRight, ArrowRight, BookOpen, Braces, ChevronRight, Database, FileText, GitFork, Layers3, Monitor, Network, Notebook, Search, Server } from 'lucide-react';

import { api } from './api';
import { APP_FLOW_ROLES, featuredDocuments, graphifyHref, notebooks, platformDiagrams } from './graphifyGuide';
import { Loading, Notice, useLoad } from './kit';
import { RepositoryLink } from './Repository';

const GRAPH_FILE = 'console/graphify/snapshot.json';
const VIEWS = [
  ['flows', 'App flows', Layers3],
  ['documents', 'Documents', FileText],
  ['diagrams', 'Visual diagrams', Network],
  ['notebooks', 'Notebooks', Notebook],
];
const FLOW_ROLES = {
  screen: [Monitor, 'Screen'],
  backend: [Server, 'Backend'],
  database: [Database, 'Database'],
  handoff: [ArrowLeftRight, 'Handoff'],
};
const INCOMING = { Imports: 'Imported by', Loads: 'Loaded by', 'Re-exports': 'Re-exported by', Calls: 'Called by', 'May call': 'May be called by' };

function Link({ href, go, children, ...props }) {
  return <a {...props} href={href} onClick={(event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }}>{children}</a>;
}

function Flow({ title, description, steps, go, revision = 'main', walkthrough }) {
  const [selected, setSelected] = useState(0);
  const active = steps[selected];
  if (!active) return null;
  return (
    <section className="con-graph-flow" aria-label={title}>
      <div className="con-graph-board">
        <h2>{title}</h2>
        <p>{description}</p>
        <ol className="con-graph-steps" aria-label="Select a step">
          {steps.map(({ name, role }, index) => {
            const [Icon, category] = FLOW_ROLES[role];
            return (
              <li key={name}>
                <button type="button" aria-label={`${category}: ${name}`} data-explore-tone={role} aria-pressed={index === selected} onClick={() => setSelected(index)}>
                  <span className="con-graph-step-meta">
                    <span className="con-graph-step-icon"><Icon size={18} aria-hidden="true" /></span>
                    <span className="con-graph-category">{category}</span>
                  </span>
                  <strong>{name}</strong>
                </button>
                {index + 1 < steps.length ? <ArrowRight className="con-graph-arrow" size={16} aria-hidden="true" /> : null}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="con-graph-inspector" data-explore-tone={active.role} aria-live="polite">
        <div key={active.name} className="con-state-change"><h3>{active.name}</h3><p>{active.detail}</p></div>
        <RepositoryLink path={active.source.path} revision={revision} line={active.source.line} go={go} className="con-link con-external">Open related file<ChevronRight size={15} aria-hidden="true" /></RepositoryLink>
        {walkthrough ? <Link href={`/explore?view=${walkthrough}`} go={go} className="con-link con-external">See the real screens<ChevronRight size={15} aria-hidden="true" /></Link> : null}
      </div>
    </section>
  );
}

function documentTitle(path) {
  return path.split('/').at(-1).replace(/\.(md|mdx)$/i, '').replace(/[-_]+/g, ' ');
}

function Documents({ go }) {
  const index = useLoad(() => api.exploreRepository('main'));
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(24);
  const term = query.trim().toLowerCase();
  const documents = (index.data?.paths ?? []).filter((path) =>
    /^(?:docs|deploy)\/.*\.mdx?$/i.test(path) && `${path} ${documentTitle(path)}`.toLowerCase().includes(term));
  return (
    <section aria-labelledby="graph-documents">
      <h2 id="graph-documents">Documents</h2>
      {!term ? <ul className="con-graph-library" aria-label="Featured documents">
        {featuredDocuments.map(([topic, title, path]) => <li key={path}>
          <RepositoryLink path={path} go={go}><span className="con-explore-icon"><BookOpen size={18} aria-hidden="true" /></span><span><small>{topic}</small><strong>{title}</strong></span><ChevronRight size={15} aria-hidden="true" /></RepositoryLink>
        </li>)}
      </ul> : null}
      <label className="con-explore-search con-graph-search">
        <Search size={17} aria-hidden="true" /><span className="con-explore-sr">Search documents</span>
        <input type="search" placeholder="Search documents" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(24); }} />
      </label>
      {index.loading && !index.data ? <Loading /> : null}
      {index.error ? <><Notice tone="bad">{index.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={index.reload}>Try again</button></> : null}
      {index.data ? <p className="con-quiet" role="status">{documents.length.toLocaleString('en-IN')} {documents.length === 1 ? 'document' : 'documents'} found</p> : null}
      {documents.length ? <ul className="con-graph-library" aria-label="Repository documents">
        {documents.slice(0, limit).map((path) => <li key={path}>
          <RepositoryLink path={path} go={go}><span className="con-explore-icon"><FileText size={17} aria-hidden="true" /></span><span><strong>{documentTitle(path)}</strong><small>{path}</small></span><ChevronRight size={15} aria-hidden="true" /></RepositoryLink>
        </li>)}
      </ul> : null}
      {documents.length > limit ? <button type="button" className="ui-btn ui-btn-secondary con-explore-more" onClick={() => setLimit(limit + 24)}>Show more documents</button> : null}
    </section>
  );
}

function DiagramView({ data, diagram, go }) {
  const diagrams = platformDiagrams(data);
  const current = diagrams.find(({ id }) => id === diagram) ?? diagrams[0];
  return (
    <>
      <nav className="con-graph-options" aria-label="Choose a diagram">
        {diagrams.map(({ id, title }) => <Link key={id} href={graphifyHref('diagrams', { diagram: id })} aria-current={id === current.id ? 'page' : undefined} go={go}>{title}</Link>)}
      </nav>
      <Flow key={current.id} {...current} revision={current.id === 'leave' ? 'guide' : 'main'} go={go} />
    </>
  );
}

function Notebooks({ notebookId, go }) {
  const current = notebooks.find(({ id }) => id === notebookId) ?? notebooks[0];
  return (
    <section aria-label="Notebooks" className="con-graph-notebooks">
      <nav className="con-graph-library" aria-label="Choose a notebook">
        {notebooks.map(({ id, title, summary }) => <Link key={id} href={graphifyHref('notebooks', { notebook: id })} go={go} aria-current={id === current.id ? 'page' : undefined}><span className="con-explore-icon"><Notebook size={18} aria-hidden="true" /></span><span><strong>{title}</strong><small>{summary}</small></span><ChevronRight size={15} aria-hidden="true" /></Link>)}
      </nav>
      <article className="con-graph-notebook">
        <h2>{current.title}</h2>
        <p className="con-lede">{current.summary}</p>
        <Link href={graphifyHref('diagrams', { diagram: current.diagram })} go={go} className="con-link con-external">Open workflow diagram<ArrowRight size={15} aria-hidden="true" /></Link>
        <ol className="con-explore-steps">
          {current.chapters.map(({ title, detail, href, view, path, line, revision, label }) => <li key={title}>
            <h3>{title}</h3><p>{detail}</p>
            {path ? <RepositoryLink path={path} line={line} revision={revision} go={go} className="con-link">{label}</RepositoryLink>
              : <Link href={href ?? `/explore?view=${view}`} go={go} className="con-link">{label}</Link>}
          </li>)}
        </ol>
      </article>
    </section>
  );
}

async function loadGraph() {
  const file = await api.exploreFile(GRAPH_FILE, 'main');
  const snapshot = JSON.parse(file.content);
  if (snapshot.schema !== 1) throw new Error('This Graphify snapshot needs to be refreshed.');
  return snapshot;
}

function fileName(path) {
  return path.split('/').at(-1);
}

function CodeLinks({ group, go }) {
  const [selected, setSelected] = useState(group.links[0].from);
  const paths = [...new Set(group.links.flatMap(({ from, to }) => [from, to]))];
  const connected = group.links.filter(({ from, to }) => from === selected || to === selected);
  return (
    <>
      <label className="con-graph-select">Focus on a file<select value={selected} onChange={(event) => setSelected(event.target.value)}>
        {paths.map((path) => <option key={path} value={path}>{path}</option>)}
      </select></label>
      <div className="con-graph-connections">
        <RepositoryLink path={selected} go={go} className="con-graph-focus"><Braces size={19} aria-hidden="true" /><strong>{fileName(selected)}</strong><small>{selected}</small></RepositoryLink>
        <ul className="con-graph-library" aria-label="Connected files">
          {connected.map(({ from, to, relation, confidence }) => {
            const outgoing = from === selected;
            const path = outgoing ? to : from;
            const direction = outgoing ? relation : INCOMING[relation];
            const evidence = confidence === 'EXTRACTED' ? 'Extracted' : 'Inferred';
            return <li key={`${from}:${to}:${relation}:${confidence}`}><RepositoryLink path={path} go={go} aria-label={`${direction} ${fileName(path)} (${evidence})`}><span className="con-explore-icon"><GitFork size={17} aria-hidden="true" /></span><span>
              <small>{direction} · {evidence}</small>
              <strong>{fileName(path)}</strong><small>{path}</small>
            </span><ChevronRight size={15} aria-hidden="true" /></RepositoryLink></li>;
          })}
        </ul>
      </div>
    </>
  );
}

function CodeConnections({ appId, go }) {
  const result = useLoad(loadGraph);
  const group = result.data?.products[appId];
  return (
    <section className="con-graph-browser" aria-labelledby="graph-code-links">
      <h2 id="graph-code-links">Code connections</h2>
      {result.loading ? <Loading /> : null}
      {result.error ? <><Notice tone="bad">{result.error.code === 'ROLE' ? result.error.message : 'The Graphify snapshot could not be opened.'}</Notice>
        {result.error.code !== 'ROLE' ? <button type="button" className="ui-btn ui-btn-secondary" onClick={result.reload}>Try again</button> : null}</> : null}
      {result.data ? <p className="con-lede">Graphify snapshot · {result.data.revision.slice(0, 7)} · File links open the current repository.</p> : null}
      {group?.links.length ? <CodeLinks key={appId} group={group} go={go} /> : null}
      {result.data && !group?.links.length ? <p className="con-quiet">No code connections were extracted for this app.</p> : null}
    </section>
  );
}

function AppFlows({ data, appId, go }) {
  const product = data.products.find(({ id }) => id === appId) ?? data.products[0];
  if (!product) return null;
  const steps = product.layers.map((layer, index) => ({
    ...layer,
    role: APP_FLOW_ROLES[index],
  }));
  return (
    <>
      <nav className="con-graph-options" aria-label="Choose an app">
        {data.products.map(({ id, name }) => <Link key={id} data-explore-app={id} href={graphifyHref('flows', { app: id })} aria-current={id === product.id ? 'page' : undefined} go={go}>{name}</Link>)}
      </nav>
      <Flow key={product.id} title={`How ${product.name} works`} description={product.purpose} steps={steps} go={go} revision="guide" />
      <CodeConnections appId={product.id} go={go} />
    </>
  );
}

function GuidedGraph({ view, params, go }) {
  const guide = useLoad(api.explore);
  if (guide.error) return <><Notice tone="bad">{guide.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={guide.reload}>Try again</button></>;
  if (!guide.data) return <Loading />;
  return view === 'diagrams'
    ? <DiagramView data={guide.data} diagram={params.get('diagram')} go={go} />
    : <AppFlows data={guide.data} appId={params.get('app')} go={go} />;
}

export default function Graphify({ params, go }) {
  const requested = params.get('graph');
  const view = VIEWS.some(([id]) => id === requested) ? requested : 'flows';
  return (
    <section className="con-graph" data-explore-tone={view} aria-labelledby="graph-title">
      <header className="con-graph-heading">
        <span className="con-explore-icon"><Network size={20} aria-hidden="true" /></span>
        <div><h2 id="graph-title">Graphify</h2><p className="con-lede">See how CLOR’s screens, services, and data connect.</p></div>
      </header>
      <nav className="con-graph-views" aria-label="Graphify views">
        {VIEWS.map(([id, label, Icon]) => <Link key={id} href={graphifyHref(id)} data-explore-tone={id} go={go} aria-current={id === view ? 'page' : undefined}><span className="con-explore-icon"><Icon size={17} aria-hidden="true" /></span>{label}</Link>)}
      </nav>
      {view === 'documents' ? <Documents go={go} /> : null}
      {view === 'notebooks' ? <Notebooks notebookId={params.get('notebook')} go={go} /> : null}
      {view === 'flows' || view === 'diagrams' ? <GuidedGraph view={view} params={params} go={go} /> : null}
    </section>
  );
}
