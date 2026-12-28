import React, { useState } from 'react';
import {
  ArrowRight, BookOpen, ChevronRight, Cloud, CodeXml, Database, ExternalLink, FileText, FolderOpen,
  GitBranch, Images, Layers3, Monitor, Network, Search, Server, Timer,
} from 'lucide-react';

import { api } from './api';
import { Loading, Notice, PageHead, Pill, useLoad } from './kit';
import VisualJourney from './VisualJourney';
import Graphify from './Graphify';
import { APP_FLOW_ROLES, graphifyHref } from './graphifyGuide';
import Repository, { RepositoryLink } from './Repository';
import PlatformGallery, { PlatformAppPreview } from './PlatformGallery';
import { PLATFORM_APPS } from './platformApps';

const SECTIONS = [
  ['/explore', 'platform', 'Platform', Layers3],
  ['/explore?view=guide', 'how', 'How it works', BookOpen],
  [graphifyHref(), 'graphify', 'Graphify', Network],
  ['/explore?view=repository', 'technical', 'Technical details', CodeXml],
];

const TECHNICAL = [
  ['/explore?view=repository', 'repository', 'Pages and files', FolderOpen],
  ['/explore?view=api', 'api', 'APIs and data', Database],
  ['/explore?view=assets', 'assets', 'Assets and infrastructure', Images],
  ['/explore?view=source', 'source', 'Leave source references', FileText],
];

function ExploreNav({ label, items, active, go, secondary }) {
  return (
    <nav className={secondary ? 'con-explore-tabs con-explore-tabs--secondary' : 'con-explore-tabs'} aria-label={label}>
      {items.map(([href, id, name, Icon]) => (
        <a key={id} href={href} data-explore-tone={id} aria-current={active === id ? 'page' : undefined} onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          go(href);
        }}><Icon size={16} aria-hidden="true" /><span>{name}</span></a>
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

const ASSET_STYLES = new Map([
  ['website/public/brand', { icon: Images, tone: 'assets', brand: true }],
  ['packages/ui/src/components/brand/ClorMark.jsx', { icon: CodeXml, tone: 'backend', brand: true }],
  ['console/web/public', { icon: Images, tone: 'screen', brand: true }],
  ['console/web/functions/api/[[path]].js', { icon: Cloud, tone: 'platform' }],
  ['deploy/aws/README.md', { icon: Cloud, tone: 'assets' }],
  ['server/src/index.ts', { icon: Timer, tone: 'backend' }],
  ['.github/workflows', { icon: GitBranch, tone: 'database' }],
]);

function SourceCards({ items, go, databases = false }) {
  return (
    <ul className="con-explore-cards">
      {items.map(({ name, detail, source }) => {
        const { icon: Icon = FileText, tone } = databases
          ? { icon: Database, tone: 'database' }
          : ASSET_STYLES.get(source.path) ?? {};
        const action = databases ? 'See database structure'
          : source.kind === 'folder' ? 'Browse folder'
            : /\.mdx?$/i.test(source.path) ? 'Read guide' : 'Open file';
        return (
          <li key={name}>
            <RepositoryLink path={source.path} revision="guide" line={source.line} go={go} className="con-source-card"
              data-explore-tone={tone} aria-label={`${name} · ${action}`}>
              <span className="con-explore-icon"><Icon size={21} aria-hidden="true" /></span>
              <div className="con-source-copy"><h3>{name}</h3><p>{detail}</p></div>
              <span className="con-source-action">{action}<ArrowRight size={16} aria-hidden="true" /></span>
            </RepositoryLink>
          </li>
        );
      })}
    </ul>
  );
}

function AssetsAndInfrastructure({ items, go }) {
  const brand = items.filter(({ source }) => ASSET_STYLES.get(source.path)?.brand);
  const operations = items.filter(({ source }) => !ASSET_STYLES.get(source.path)?.brand);
  return (
    <section aria-labelledby="assets-title">
      <header className="con-explore-view-head">
        <h2 id="assets-title">Assets and infrastructure</h2>
        <p className="con-lede">Find CLOR artwork, deployment guides, and the workflows that keep the platform running.</p>
      </header>
      {brand.length ? (
        <section className="con-explore-collection" aria-labelledby="assets-brand">
          <h3 id="assets-brand">Brand and imagery</h3>
          <SourceCards items={brand} go={go} />
        </section>
      ) : null}
      {operations.length ? (
        <section className="con-explore-collection" aria-labelledby="assets-operations">
          <h3 id="assets-operations">Hosting and operations</h3>
          <SourceCards items={operations} go={go} />
        </section>
      ) : null}
    </section>
  );
}

function ApiAndData({ data, go }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const endpoints = data.endpoints.filter(({ product, name, method, path }) => `${product} ${name} ${method} ${path}`.toLowerCase().includes(term));
  return (
    <>
      <section aria-labelledby="api-title">
        <div className="con-explore-section-head con-explore-view-head">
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
                <summary>
                  <span className="con-api-method" data-explore-tone={endpoint.method === 'GET' ? 'screen' : 'backend'}><Pill>{endpoint.method}</Pill></span>
                  <span className="con-api-option"><strong>{endpoint.name}</strong><small>{endpoint.product}</small></span>
                  <ChevronRight size={16} aria-hidden="true" />
                </summary>
                <div className="con-api-detail con-state-change">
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
        <SourceCards go={go} items={data.stores} databases />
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
      <ExploreNav secondary label="Technical sections" items={TECHNICAL} active={view} go={go} />
      {guide.error ? <div><Notice tone="bad">{guide.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={guide.reload}>Try again</button></div> : null}
      {guide.loading ? <Loading /> : null}
      {data ? (
        <>
          {view === 'repository' ? <Repository key={revision} data={data} path={path} revision={revision} line={line} go={go} /> : null}
          {view === 'api' ? <ApiAndData data={data} go={go} /> : null}
          {view === 'source' ? <LeaveGuide data={data} go={go} /> : null}
          {view === 'assets' ? <AssetsAndInfrastructure items={data.assets} go={go} /> : null}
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
  const app = PLATFORM_APPS.find(({ id }) => id === appId);
  return app ? <ProductMap app={app} go={go} /> : <PlatformGallery go={go} />;
}

function ProductMap({ app, go }) {
  const guide = useLoad(api.explore);
  const product = guide.data?.products.find(({ id }) => id === app.id);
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
      <PageHead title="Explore" titleClassName="con-display-title" />
      <ExploreNav label="Explore sections" items={SECTIONS} active={section} go={go} />
      {section === 'platform' ? <PlatformView appId={params.get('app')} go={go} /> : null}
      {section === 'how' ? <VisualJourney /> : null}
      {section === 'graphify' ? <Graphify params={params} go={go} /> : null}
      {section === 'technical' ? <TechnicalDetails view={view} path={path} revision={revision} line={line} go={go} /> : null}
    </div>
  );
}
