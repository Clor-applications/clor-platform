import React, { useState } from 'react';
import { ArrowRight, BookOpen, ChevronRight, Database, ExternalLink, Monitor, Search, Server } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, PageHead, Pill, useLoad } from './kit';
import VisualJourney from './VisualJourney';
import Graphify from './Graphify';
import { APP_FLOW_ROLES, graphifyHref } from './graphifyGuide';
import Repository, { RepositoryLink } from './Repository';
import PlatformGallery, { PlatformAppPreview } from './PlatformGallery';
import { PLATFORM_APPS } from './platformApps';

const SECTIONS = [
  ['/explore', 'platform', 'Platform'],
  ['/explore?view=guide', 'how', 'How it works'],
  [graphifyHref(), 'graphify', 'Graphify'],
  ['/explore?view=repository', 'technical', 'Technical details'],
];

const TECHNICAL = [
  ['/explore?view=repository', 'repository', 'Pages and files'],
  ['/explore?view=api', 'api', 'APIs and data'],
  ['/explore?view=assets', 'assets', 'Assets and infrastructure'],
  ['/explore?view=source', 'source', 'Leave source references'],
];

function ExploreNav({ label, items, active, go }) {
  return (
    <nav className="con-explore-tabs" aria-label={label}>
      {items.map(([href, id, name]) => (
        <a key={id} href={href} data-explore-tone={id} aria-current={active === id ? 'page' : undefined} onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          go(href);
        }}>{name}</a>
      ))}
    </nav>
  );
}

function SourceLink({ source, go, label = 'Open in Console' }) {
  return (
    <RepositoryLink className="con-link con-external" path={source.path} revision="guide" line={source.line} go={go}>
      {label}<ChevronRight size={14} aria-hidden="true" />
    </RepositoryLink>
  );
}

function PlatformMap({ product, go }) {
  const icons = [Monitor, Server, Database];
  return (
    <section className="con-map" aria-labelledby="platform-component-title">
      <div className="con-map-body">
        <div className="con-explore-section-head">
          <h2 id="platform-component-title">Behind the scenes</h2>
          <a className="con-link con-external" href={graphifyHref('flows', { app: product.id })} onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            go(event.currentTarget.getAttribute('href'));
          }}>Open in Graphify<ChevronRight size={15} aria-hidden="true" /></a>
        </div>
        <ol className="con-map-layers" aria-label={`${product.name} from screen to database`}>
          {product.layers.map(({ name, detail, source }, index) => {
            const Icon = icons[index];
            return (
              <li className="con-map-layer" key={name} data-explore-tone={APP_FLOW_ROLES[index]}>
                <span className="con-explore-icon"><Icon size={18} aria-hidden="true" /></span>
                <div className="con-map-layer-label">{['What you see', 'What CLOR does', 'Where it’s stored'][index]}</div>
                <h3>{name}</h3>
                <p>{detail}</p>
                <SourceLink go={go} source={source} label={index === 2 ? 'See database structure' : 'Open in Console'} />
                {index < product.layers.length - 1 ? <ArrowRight className="con-map-arrow" size={18} aria-hidden="true" /> : null}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function LeaveGuide({ data, go }) {
  return (
    <section aria-labelledby="guide-title">
      <div className="con-explore-intro">
        <span className="con-explore-icon"><BookOpen size={20} aria-hidden="true" /></span>
        <div>
          <h2 id="guide-title">Leave source references</h2>
          <p className="con-lede">Follow a request from the employee’s screen to the database and back.</p>
        </div>
      </div>
      <ol className="con-explore-steps">
        {data.leave.map(({ title, detail, source }) => (
          <li key={title}>
            <h3>{title}</h3>
            <p>{detail}</p>
            <SourceLink go={go} source={source} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function SourceCards({ items, go, linkLabel = 'Open in Console' }) {
  return (
    <ul className="con-explore-cards">
      {items.map(({ name, detail, source }) => (
        <li key={name}>
          <h3>{name}</h3><p>{detail}</p><SourceLink go={go} source={source} label={linkLabel} />
        </li>
      ))}
    </ul>
  );
}

function ApiAndData({ data, go }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const endpoints = data.endpoints.filter(({ product, name, method, path }) => `${product} ${name} ${method} ${path}`.toLowerCase().includes(term));
  return (
    <>
      <section aria-labelledby="api-title">
        <div className="con-explore-section-head">
          <div><h2 id="api-title">API reference</h2><p className="con-lede">Internal operations used in the leave walkthrough.</p></div>
          <a className="ui-btn ui-btn-secondary con-external" href="https://api.clor.in/v1/docs" target="_blank" rel="noreferrer">Public Attendance API<ExternalLink size={14} aria-hidden="true" /></a>
        </div>
        <label className="con-explore-search">
          <Search size={17} aria-hidden="true" />
          <span className="con-explore-sr">Find an API operation</span>
          <input type="search" placeholder="Find an API operation" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {endpoints.length ? (
          <div className="con-api-list">
            {endpoints.map((endpoint) => (
              <details key={`${endpoint.method}:${endpoint.path}`}>
                <summary><Pill>{endpoint.method}</Pill><strong>{endpoint.name}</strong><ChevronRight size={16} aria-hidden="true" /></summary>
                <div className="con-api-detail">
                  <code>{endpoint.path}</code>
                  <dl><dt>Who can use it</dt><dd>{endpoint.permission}</dd><dt>What it returns</dt><dd>{endpoint.result}</dd></dl>
                  {endpoint.example ? <div className="con-api-example"><strong>Example response (excerpt)</strong><pre>{JSON.stringify(endpoint.example, null, 2)}</pre></div> : null}
                  <SourceLink go={go} source={endpoint.source} />
                </div>
              </details>
            ))}
          </div>
        ) : <p className="con-quiet" role="status">No matching operations.</p>}
      </section>
      <section className="con-section" aria-labelledby="data-title">
        <h2 id="data-title">Databases</h2>
        <SourceCards go={go} items={data.stores} linkLabel="See database structure" />
        <figure className="con-data-relation">
          <figcaption><strong>How leave records are connected</strong><p className="con-lede">Each leave request refers to an employee and a leave type.</p></figcaption>
          <ol aria-label="Leave data in the People database">
            {data.leaveModels.map(({ name, reference, source }, index) => (
              <li key={name}>
                <SourceLink go={go} source={source} label={name} />
                <span className="con-quiet">{reference}</span>
                {index < data.leaveModels.length - 1 ? <ChevronRight size={16} className="con-data-arrow" aria-hidden="true" /> : null}
              </li>
            ))}
          </ol>
        </figure>
      </section>
    </>
  );
}

function TechnicalDetails({ view, path, revision, line, go }) {
  const guide = useLoad(api.explore);
  const { data } = guide;
  return (
    <>
      <ExploreNav label="Technical sections" items={TECHNICAL} active={view} go={go} />
      {guide.error ? <div><Notice tone="bad">{guide.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={guide.reload}>Try again</button></div> : null}
      {guide.loading ? <Loading /> : null}
      {data ? (
        <>
          {view === 'repository' ? <Repository key={revision} data={data} path={path} revision={revision} line={line} go={go} /> : null}
          {view === 'api' ? <ApiAndData data={data} go={go} /> : null}
          {view === 'source' ? <LeaveGuide data={data} go={go} /> : null}
          {view === 'assets' ? (
            <section aria-labelledby="assets-title">
              <h2 id="assets-title">Assets and infrastructure</h2>
              <SourceCards go={go} items={data.assets} />
            </section>
          ) : null}
          {view !== 'repository' ? <GuideVersion data={data} /> : null}
        </>
      ) : null}
    </>
  );
}

function GuideVersion({ data }) {
  return (
    <p className="con-quiet con-explore-version">
      Guide snapshot <code className="con-key">{data.guideRevision.slice(0, 7)}</code>
    </p>
  );
}

function PlatformView({ appId, go }) {
  const guide = useLoad(api.explore);
  const app = PLATFORM_APPS.find(({ id }) => id === appId);
  if (!app) return <PlatformGallery preview={guide.data?.preview} go={go} />;
  const product = guide.data?.products.find(({ id }) => id === appId);
  return (
    <>
      <PlatformAppPreview app={app} go={go} />
      {guide.error ? <div><Notice tone="bad">{guide.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={guide.reload}>Try again</button></div> : null}
      {guide.loading ? <Loading /> : null}
      {product ? <><PlatformMap product={product} go={go} /><GuideVersion data={guide.data} /></> : null}
    </>
  );
}

export default function Explore({ go }) {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view');
  const path = params.get('path') || '';
  const revision = params.get('revision') === 'guide' ? 'guide' : 'main';
  const requestedLine = Number(params.get('line'));
  const line = Number.isSafeInteger(requestedLine) && requestedLine > 0 ? requestedLine : 1;
  const section = ['guide', 'how'].includes(view) ? 'how' : view === 'graphify' ? 'graphify' : TECHNICAL.some(([, id]) => id === view) ? 'technical' : 'platform';
  return (
    <div className="con-explore">
      <PageHead title="Explore" />
      <ExploreNav label="Explore sections" items={SECTIONS} active={section} go={go} />
      {section === 'platform' ? <PlatformView appId={params.get('app')} go={go} /> : null}
      {section === 'how' ? <VisualJourney /> : null}
      {section === 'graphify' ? <Graphify params={params} go={go} /> : null}
      {section === 'technical' ? <TechnicalDetails view={view} path={path} revision={revision} line={line} go={go} /> : null}
    </div>
  );
}
