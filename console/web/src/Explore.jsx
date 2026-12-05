import React, { useState } from 'react';
import { ArrowRight, BookOpen, ChevronRight, CodeXml, Database, ExternalLink, File, Folder, Monitor, Search, Server } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, PageHead, Pill, When, useLoad } from './kit';
import VisualJourney from './VisualJourney';

const SECTIONS = [
  ['/explore', 'how', 'How it works'],
  ['/explore?view=map', 'map', 'Platform map'],
  ['/explore?view=repository', 'technical', 'Technical details'],
];

const TECHNICAL = [
  ['/explore?view=repository', 'repository', 'Code and folders'],
  ['/explore?view=api', 'api', 'APIs and data'],
  ['/explore?view=assets', 'assets', 'Assets and infrastructure'],
  ['/explore?view=source', 'source', 'Leave source references'],
];

function ExploreNav({ label, items, active, go }) {
  return (
    <nav className="con-explore-tabs" aria-label={label}>
      {items.map(([href, id, name]) => (
        <a key={id} href={href} aria-current={active === id ? 'page' : undefined} onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          go(href);
        }}>{name}</a>
      ))}
    </nav>
  );
}

function githubPath(repository, revision, path, folder = false, line) {
  const segments = path.split('/').map(encodeURIComponent).join('/');
  return `${repository}/${folder ? 'tree' : 'blob'}/${revision}/${segments}${line ? `#L${line}` : ''}`;
}

function SourceLink({ data, source, label = 'View source' }) {
  const folder = source.kind === 'folder';
  return (
    <a className="con-link con-external" href={githubPath(data.repository, data.guideRevision, source.path, folder, source.line)} target="_blank" rel="noreferrer">
      {label}<ExternalLink size={13} aria-hidden="true" />
    </a>
  );
}

function PlatformMap({ data }) {
  const overview = useLoad(api.overview);
  const [selected, setSelected] = useState(data.products[0].id);
  const product = data.products.find(({ id }) => id === selected);
  const icons = [Monitor, Server, Database];
  const deployedApi = overview.data?.rows.find(({ key }) => key === 'api');
  return (
    <>
      <section className="con-map" aria-label="CLOR platform map">
        <div className="con-map-top">
          <h2>Choose a CLOR app</h2>
          <div className="con-map-products" role="group" aria-label="Select a product">
            {data.products.map(({ id, name }) => (
              <button key={id} type="button" className="con-map-product" aria-pressed={selected === id} onClick={() => setSelected(id)}>{name}</button>
            ))}
          </div>
        </div>
        <div className="con-map-body">
          <h2>{product.name}</h2>
          <p className="con-lede">{product.purpose}</p>
          <ol className="con-map-layers" aria-label={`${product.name} from screen to database`}>
            {product.layers.map(({ name, detail, source }, index) => {
              const Icon = icons[index];
              return (
                <li className="con-map-layer" key={name}>
                  <span className="con-explore-icon"><Icon size={18} aria-hidden="true" /></span>
                  <div className="con-map-layer-label">{['What you see', 'What CLOR does', 'Where it’s stored'][index]}</div>
                  <h3>{name}</h3>
                  <p>{detail}</p>
                  <SourceLink data={data} source={source} label={index === 2 ? 'See database structure' : 'View source'} />
                  {index < product.layers.length - 1 ? <ArrowRight className="con-map-arrow" size={18} aria-hidden="true" /> : null}
                </li>
              );
            })}
          </ol>
        </div>
      </section>
      {deployedApi ? (
        <div className="con-explore-status">
          <span><strong>{data.preview ? 'Demo API status' : 'Production API'}</strong> {deployedApi.fact}</span>
          <Pill tone={deployedApi.tone}>{deployedApi.state}</Pill>
          {deployedApi.checkedAt ? <span className="con-quiet">Checked <When at={deployedApi.checkedAt} /></span> : null}
        </div>
      ) : <p className="con-quiet">{overview.loading ? 'Checking production API…' : 'Production API status is unavailable.'}</p>}
    </>
  );
}

function LeaveGuide({ data }) {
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
            <SourceLink data={data} source={source} />
          </li>
        ))}
      </ol>
    </section>
  );
}

const PAGE_SIZE = 60;

function Repository({ data }) {
  const index = useLoad(api.exploreRepository);
  const [folder, setFolder] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);

  function openFolder(path) {
    setFolder(path);
    setQuery('');
    setLimit(PAGE_SIZE);
  }

  if (!index.data) {
    return index.error ? <div><Notice tone="bad">{index.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={index.reload}>Try again</button></div> : <Loading />;
  }
  const { paths, sha, stale, truncated, preview, checkedAt } = index.data;
  const search = query.trim().toLowerCase();
  const prefix = folder ? `${folder}/` : '';
  const childFolders = new Set();
  const files = [];
  for (const path of paths) {
    if (search) {
      if (path.toLowerCase().includes(search)) files.push({ path, name: path });
    } else if (path.startsWith(prefix)) {
      const [name, ...rest] = path.slice(prefix.length).split('/');
      if (rest.length) childFolders.add(name);
      else files.push({ path, name });
    }
  }
  const entries = [...Array.from(childFolders, (name) => ({ name, path: prefix + name, folder: true })), ...files];
  const crumbs = folder ? folder.split('/') : [];
  return (
    <section aria-labelledby="repo-title">
      <div className="con-explore-intro">
        <span className="con-explore-icon"><CodeXml size={20} aria-hidden="true" /></span>
        <div>
          <h2 id="repo-title">CLOR repository</h2>
          <p className="con-lede">{paths.length.toLocaleString('en-IN')} files · {preview ? 'Local preview at' : 'GitHub main at'} <a className="con-link" href={`${data.repository}/commit/${sha}`} target="_blank" rel="noreferrer">{sha.slice(0, 7)}</a>{checkedAt ? <> · Checked <When at={checkedAt} /></> : null}</p>
        </div>
      </div>
      {stale ? <Notice>GitHub could not be reached. Showing the last available revision.</Notice> : null}
      {truncated ? <Notice>GitHub supplied a partial index. Some files may be missing from these results.</Notice> : null}
      {index.error ? <Notice tone="bad">{index.error.message}</Notice> : null}
      <div className="con-explore-filter">
        <label className="con-explore-search">
          <Search size={17} aria-hidden="true" />
          <span className="con-explore-sr">Search all files</span>
          <input type="search" placeholder="Search all files by name or path" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }} />
        </label>
        <button type="button" className="ui-btn ui-btn-secondary" onClick={index.reload} disabled={index.loading}>{index.loading ? 'Checking…' : 'Refresh index'}</button>
      </div>
      {search ? <p className="con-quiet" role="status">{entries.length.toLocaleString('en-IN')} {entries.length === 1 ? 'file' : 'files'} found</p> : (
        <nav className="con-explore-crumbs" aria-label="Current folder">
          <button type="button" className="con-link" aria-current={crumbs.length ? undefined : 'location'} onClick={() => openFolder('')}>Repository</button>
          {crumbs.map((part, i) => (
            <React.Fragment key={crumbs.slice(0, i + 1).join('/')}>
              <ChevronRight size={14} aria-hidden="true" />
              <button type="button" className="con-link" aria-current={i === crumbs.length - 1 ? 'location' : undefined} onClick={() => openFolder(crumbs.slice(0, i + 1).join('/'))}>{part}</button>
            </React.Fragment>
          ))}
        </nav>
      )}
      {entries.length ? (
        <ul className="con-explore-files" aria-label="Repository files and folders">
          {entries.slice(0, limit).map((entry) => (
            <li key={entry.path}>
              {entry.folder ? (
                <button type="button" onClick={() => openFolder(entry.path)}><Folder size={16} aria-hidden="true" /><span>{entry.name}</span><ChevronRight size={15} aria-hidden="true" /></button>
              ) : (
                <a href={githubPath(data.repository, sha, entry.path)} target="_blank" rel="noreferrer"><File size={16} aria-hidden="true" /><span>{entry.name}</span><ExternalLink size={14} aria-hidden="true" /></a>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="con-quiet">{search ? 'Try a shorter name or a different folder path.' : 'There are no files in this folder.'}</p>}
      {entries.length > limit ? <button type="button" className="ui-btn ui-btn-secondary con-explore-more" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more files and folders</button> : null}
    </section>
  );
}

function SourceCards({ data, items, linkLabel = 'View source' }) {
  return (
    <ul className="con-explore-cards">
      {items.map(({ name, detail, source }) => (
        <li key={name}>
          <h3>{name}</h3><p>{detail}</p><SourceLink data={data} source={source} label={linkLabel} />
        </li>
      ))}
    </ul>
  );
}

function ApiAndData({ data }) {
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
                  <SourceLink data={data} source={endpoint.source} />
                </div>
              </details>
            ))}
          </div>
        ) : <p className="con-quiet" role="status">No matching operations.</p>}
      </section>
      <section className="con-section" aria-labelledby="data-title">
        <h2 id="data-title">Databases</h2>
        <SourceCards data={data} items={data.stores} linkLabel="See database structure" />
        <figure className="con-data-relation">
          <figcaption><strong>How leave records are connected</strong><p className="con-lede">Each leave request refers to an employee and a leave type.</p></figcaption>
          <ol aria-label="Leave data in the People database">
            {data.leaveModels.map(({ name, reference, source }, index) => (
              <li key={name}>
                <SourceLink data={data} source={source} label={name} />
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

function TechnicalDetails({ view, go }) {
  const guide = useLoad(api.explore);
  const { data } = guide;
  return (
    <>
      <ExploreNav label="Technical sections" items={TECHNICAL} active={view} go={go} />
      {guide.error ? <div><Notice tone="bad">{guide.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={guide.reload}>Try again</button></div> : null}
      {guide.loading ? <Loading /> : null}
      {data ? (
        <>
          {view === 'repository' ? <Repository data={data} /> : null}
          {view === 'api' ? <ApiAndData data={data} /> : null}
          {view === 'source' ? <LeaveGuide data={data} /> : null}
          {view === 'assets' ? (
            <section aria-labelledby="assets-title">
              <h2 id="assets-title">Assets and infrastructure</h2>
              <SourceCards data={data} items={data.assets} />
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
      Guide reviewed at <a className="con-link" href={`${data.repository}/commit/${data.guideRevision}`} target="_blank" rel="noreferrer">{data.guideRevision.slice(0, 7)}</a>
    </p>
  );
}

function MapView() {
  const guide = useLoad(api.explore);
  if (guide.error) return <div><Notice tone="bad">{guide.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={guide.reload}>Try again</button></div>;
  if (!guide.data) return <Loading />;
  return <><PlatformMap data={guide.data} /><GuideVersion data={guide.data} /></>;
}

export default function Explore({ go }) {
  const view = new URLSearchParams(window.location.search).get('view');
  const section = view === 'map' ? 'map' : TECHNICAL.some(([, id]) => id === view) ? 'technical' : 'how';
  return (
    <div className="con-explore">
      <PageHead title="Explore" />
      <ExploreNav label="Explore sections" items={SECTIONS} active={section} go={go} />
      {section === 'how' ? <VisualJourney /> : null}
      {section === 'map' ? <MapView /> : null}
      {section === 'technical' ? <TechnicalDetails view={view} go={go} /> : null}
    </div>
  );
}
