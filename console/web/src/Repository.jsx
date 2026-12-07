import React, { lazy, Suspense, useState } from 'react';
import { ArrowRight, BookOpen, ChevronLeft, ChevronRight, CodeXml, Database, File, Folder, Layers3, Search, Server } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, Pill, When, useLoad } from './kit';
import { describePath, readRelativePath, repositoryHref, sourceNotes, sourceOutline } from './repositoryPaths';

const DocumentMarkdown = lazy(() => import('./DocumentMarkdown'));
const PAGE_SIZE = 60;
const CODE_PAGE_SIZE = 160;
const START_HERE = [
  ['apps', 'App screens', 'Pages and shared components', Layers3, 'screen'],
  ['server/src/routes', 'APIs', 'Requests the server accepts', Server, 'backend'],
  ['server/prisma', 'Database structure', 'Tables and fields', Database, 'database'],
  ['docs', 'Guides and documents', 'Design decisions and operating notes', BookOpen, 'documents'],
];

export function RepositoryLink({ path, revision, line, go, children, ...props }) {
  const href = repositoryHref(path, revision, line);
  return (
    <a {...props} href={href} onClick={(event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(href);
    }}>{children}</a>
  );
}

function repositoryEntries(paths, path, query) {
  const prefix = path ? `${path}/` : '';
  const folders = new Set();
  const files = [];
  for (const candidate of paths) {
    if (query) {
      if (candidate.toLowerCase().includes(query)) files.push({ name: candidate, fullPath: candidate });
    } else if (candidate.startsWith(prefix)) {
      const tail = candidate.slice(prefix.length);
      const slash = tail.indexOf('/');
      if (slash >= 0) folders.add(tail.slice(0, slash));
      else files.push({ name: tail, fullPath: candidate });
    }
  }
  return [...Array.from(folders, (name) => ({ name, fullPath: prefix + name, folder: true })), ...files];
}

function FileList({ entries, limit, revision, go, selected }) {
  return (
    <ul className="con-explore-files" aria-label="Repository files and folders">
      {entries.slice(0, limit).map(({ name, fullPath, folder }) => {
        const Icon = folder ? Folder : File;
        return (
          <li key={fullPath}>
            <RepositoryLink path={fullPath} revision={revision} go={go} aria-current={fullPath === selected ? 'page' : undefined}>
              <Icon size={16} aria-hidden="true" />
              <span>{name}{folder && describePath(fullPath) ? <small>{describePath(fullPath)}</small> : null}</span>
              <ChevronRight size={15} aria-hidden="true" />
            </RepositoryLink>
          </li>
        );
      })}
    </ul>
  );
}

function Crumbs({ path, revision, go }) {
  const segments = path ? path.split('/') : [];
  return (
    <nav className="con-explore-crumbs" aria-label="Repository location">
      <RepositoryLink path="" revision={revision} go={go} className="con-link" aria-current={!path ? 'location' : undefined}>CLOR repository</RepositoryLink>
      {segments.map((part, i) => {
        const current = i === segments.length - 1;
        const parent = segments.slice(0, i + 1).join('/');
        return (
          <React.Fragment key={parent}>
            <ChevronRight size={14} aria-hidden="true" />
            {current ? <span aria-current="location">{part}</span> :
              <RepositoryLink path={parent} revision={revision} go={go} className="con-link">{part}</RepositoryLink>}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

function Doc({ file, paths, revision, go }) {
  function local(href) {
    return paths.has(href) || Array.from(paths).some((entry) => entry.startsWith(`${href}/`));
  }
  function target(href) {
    const sameRepo = /^https:\/\/github\.com\/Clor-applications\/clor-platform\/(?:blob|tree)\/([^/]+)\/(.+)$/i.exec(href || '');
    if (sameRepo && ['main', file.sha].includes(sameRepo[1])) return readRelativePath('', sameRepo[2]);
    return readRelativePath(file.path, href);
  }
  return (
    <div className="con-repo-doc">
      <Suspense fallback={<Loading />}>
        <DocumentMarkdown components={{
          table: ({ children }) => <div className="con-repo-table" role="region" aria-label="Document table" tabIndex={0}><table>{children}</table></div>,
          a: ({ href, children }) => {
            if (href?.startsWith('#')) return <a href={href} className="con-link">{children}</a>;
            const path = target(href);
            if (path && local(path)) return <RepositoryLink path={path} revision={revision} go={go} className="con-link">{children}</RepositoryLink>;
            if (href && !/github\.com\/Clor-applications\/clor-platform/i.test(href) && /^https?:\/\//i.test(href)) {
              return <a href={href} className="con-link" target="_blank" rel="noreferrer">{children}</a>;
            }
            return <span>{children}</span>;
          },
          img: ({ src, alt }) => {
            const path = target(src);
            return path && paths.has(path) ? <RepositoryLink path={path} revision={revision} go={go} className="con-link">{alt || 'Open image'}</RepositoryLink> : <span>{alt}</span>;
          },
        }}>{file.content}</DocumentMarkdown>
      </Suspense>
    </div>
  );
}

function Code({ lines, line, setSourceLine }) {
  const start = Math.floor((line - 1) / CODE_PAGE_SIZE) * CODE_PAGE_SIZE;
  return (
    <>
      <div className="con-repo-code-tools">
        <button type="button" className="ui-btn ui-btn-secondary" disabled={start === 0} onClick={() => setSourceLine(start - CODE_PAGE_SIZE + 1)}><ChevronLeft size={16} aria-hidden="true" />Previous lines</button>
        <span className="con-quiet">Lines {start + 1}–{Math.min(lines.length, start + CODE_PAGE_SIZE)} of {lines.length}</span>
        <button type="button" className="ui-btn ui-btn-secondary" disabled={start + CODE_PAGE_SIZE >= lines.length} onClick={() => setSourceLine(start + CODE_PAGE_SIZE + 1)}>Next lines<ChevronRight size={16} aria-hidden="true" /></button>
      </div>
      <pre className="con-repo-code" tabIndex={0} aria-label="Source code">
        <code>{lines.slice(start, start + CODE_PAGE_SIZE).map((source, i) => (
          <span className="con-repo-code-line" key={start + i + 1} data-selected={line === start + i + 1}>
            <span aria-hidden="true">{start + i + 1}</span>{source || ' '}
          </span>
        ))}</code>
      </pre>
    </>
  );
}

function ScreenList({ screens, revision, go }) {
  const [limit, setLimit] = useState(12);
  if (!screens.length) return null;
  return (
    <section className="con-repo-section" aria-labelledby="repository-app-screens">
      <h3 id="repository-app-screens">App screens</h3>
      <ul className="con-repo-screen-grid">
        {screens.slice(0, limit).map(({ label, path }) => (
          <li key={`${label}:${path}`}><RepositoryLink path={path} revision={revision} go={go}><Layers3 size={17} aria-hidden="true" /><span>{label}</span><ChevronRight size={15} aria-hidden="true" /></RepositoryLink></li>
        ))}
      </ul>
      {limit < screens.length ? <button type="button" className="ui-btn ui-btn-secondary con-explore-more" onClick={() => setLimit(limit + 24)}>Show more screens</button> : null}
    </section>
  );
}

function Outline({ outline, line, openCode }) {
  const [selected, setSelected] = useState(null);
  const model = outline.models.find(({ name }) => name === selected) ??
    outline.models.filter((model) => model.line <= line).at(-1) ?? outline.models[0];
  return (
    <>
      {model ? (
        <section className="con-repo-section" aria-labelledby="repository-tables">
          <h3 id="repository-tables">Database tables</h3>
          <label className="con-repo-model">Choose a table <select value={model.name} onChange={(event) => setSelected(event.target.value)}>
            {outline.models.map(({ name }) => <option key={name}>{name}</option>)}
          </select></label>
          <dl className="con-repo-fields">
            {model.fields.map(({ name, type }) => <div key={name}><dt>{name}</dt><dd>{type}</dd></div>)}
          </dl>
          <button type="button" className="ui-btn ui-btn-secondary" onClick={() => openCode(model.line)}>See full table in source</button>
        </section>
      ) : null}
      {outline.sections.length ? (
        <section className="con-repo-section" aria-labelledby="repository-outline">
          <h3 id="repository-outline">What’s inside</h3>
          <ul className="con-repo-outline">
            {outline.sections.slice(0, 12).map(({ name, method, line }) => (
              <li key={line}><button type="button" onClick={() => openCode(line)}>{method ? <Pill>{method}</Pill> : <CodeXml size={15} aria-hidden="true" />}<span>{name}</span><ChevronRight size={15} aria-hidden="true" /></button></li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function FileView({ data, path, revision, line, paths, go }) {
  const result = useLoad(() => api.exploreFile(path, revision));
  const [sourceLine, setSourceLine] = useState(Math.max(1, line || 1));
  const [showCode, setShowCode] = useState(false);
  const file = result.data;
  if (result.error) {
    return (
      <div>
        <Notice tone="bad">{result.error.message}</Notice>
        {result.error.code !== 'ROLE' ? <button type="button" className="ui-btn ui-btn-secondary" onClick={result.reload}>Try again</button> : null}
      </div>
    );
  }
  if (!file) return <Loading />;
  const notes = sourceNotes(data, path);
  const outline = file.kind === 'text' ? sourceOutline(path, file.content, paths) : null;
  const description = describePath(path);
  function openCode(number) {
    setSourceLine(number);
    setShowCode(true);
  }
  return (
    <article className="con-repo-reader" aria-labelledby="repo-file-title">
      <header className="con-repo-file-head">
        <div>
          <h2 id="repo-file-title">{path.split('/').at(-1)}</h2>
          <p className="con-quiet">{path}</p>
        </div>
        {outline ? <button type="button" className="ui-btn ui-btn-secondary" aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>{showCode ? 'Hide code' : 'Show code'}</button> : null}
      </header>
      {notes.length || description ? (
        <section className="con-repo-section" aria-labelledby="repo-purpose">
          <h3 id="repo-purpose">What it does</h3>
          {notes.length ? <ul className="con-repo-notes">{notes.map(({ name, title, detail }) => <li key={name ?? title}><strong>{name ?? title}</strong><p>{detail}</p></li>)}</ul> :
            <p className="con-lede">{description}</p>}
        </section>
      ) : null}
      {file.kind === 'document' ? <Doc file={file} paths={paths} revision={revision} go={go} /> : null}
      {/* Image previews stay in an img element so SVG is treated as an image. */}
      {file.kind === 'image' ? <figure className="con-repo-image"><img alt={path.split('/').at(-1)} src={`data:${file.mime};base64,${file.content}`} /></figure> : null}
      {file.kind === 'large' ? <Notice>This file is larger than the Console’s preview limit.</Notice> : null}
      {file.kind === 'binary' ? <Notice>The Console lists this file. This format has no built-in preview.</Notice> : null}
      {outline ? (
        <>
          <ScreenList screens={outline.screens} revision={revision} go={go} />
          <Outline outline={outline} line={line} openCode={openCode} />
          {outline.dependencies.length ? (
            <section className="con-repo-section" aria-labelledby="repository-related">
              <h3 id="repository-related">Files this uses</h3>
              <ul className="con-repo-related">
                {outline.dependencies.map((dependency) => <li key={dependency}><RepositoryLink path={dependency} revision={revision} go={go}><File size={15} aria-hidden="true" />{dependency}<ArrowRight size={14} aria-hidden="true" /></RepositoryLink></li>)}
              </ul>
            </section>
          ) : null}
          {!showCode && !outline.sections.length && !outline.models.length && !description && !notes.length ? <p className="con-quiet">Open the code to read this file.</p> : null}
          {showCode ? <Code lines={outline.lines} line={Math.min(sourceLine, outline.lines.length)} setSourceLine={setSourceLine} /> : null}
        </>
      ) : null}
    </article>
  );
}

export default function Repository({ data, path, revision, line, go }) {
  const index = useLoad(() => api.exploreRepository(revision));
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  if (!index.data) return index.error ? <><Notice tone="bad">{index.error.message}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={index.reload}>Try again</button></> : <Loading />;
  const { paths, sha, stale, truncated, checkedAt, preview } = index.data;
  const pathSet = new Set(paths);
  const filePath = pathSet.has(path);
  const search = query.trim().toLowerCase();
  const folder = filePath ? path.split('/').slice(0, -1).join('/') : path;
  function navigate(href) {
    setQuery('');
    setLimit(PAGE_SIZE);
    go(href);
  }
  const entries = repositoryEntries(paths, folder, search);
  const folderSummary = path && !filePath && !search ? sourceNotes(data, path)[0]?.detail || describePath(path) : '';
  return (
    <section aria-labelledby="repo-title">
      <div className="con-explore-intro">
        <span className="con-explore-icon"><CodeXml size={20} aria-hidden="true" /></span>
        <div>
          <h2 id="repo-title">Pages, folders and code</h2>
          <p className="con-lede">{paths.length.toLocaleString('en-IN')} files · {revision === 'guide' ? 'Guide snapshot' : preview ? 'Local preview' : 'Current repository'} <code className="con-key">{sha.slice(0, 7)}</code>{checkedAt ? <> · <When at={checkedAt} /></> : null}</p>
        </div>
      </div>
      {revision === 'guide' ? <RepositoryLink revision="main" path="" go={navigate} className="con-link">Browse the current repository</RepositoryLink> : null}
      {stale ? <Notice>Showing the last available repository index.</Notice> : null}
      {truncated ? <Notice>The repository returned a partial index.</Notice> : null}
      {index.error ? <Notice tone="bad">{index.error.message}</Notice> : null}
      {!path && !search && revision === 'main' ? (
        <div className="con-repo-start">
          {START_HERE.map(([location, label, detail, Icon, tone]) => (
            <RepositoryLink key={location} path={location} revision={revision} go={navigate} data-explore-tone={tone}>
              <span className="con-explore-icon"><Icon size={18} aria-hidden="true" /></span>
              <span><strong>{label}</strong><small>{detail}</small></span>
              <ArrowRight size={15} aria-hidden="true" />
            </RepositoryLink>
          ))}
        </div>
      ) : null}
      <div className="con-explore-filter">
        <label className="con-explore-search">
          <Search size={17} aria-hidden="true" /><span className="con-explore-sr">Search all files</span>
          <input type="search" placeholder="Search a page, file, or folder" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }} />
        </label>
        <button type="button" className="ui-btn ui-btn-secondary" onClick={index.reload} disabled={index.loading}>{index.loading ? 'Checking…' : 'Refresh index'}</button>
      </div>
      {!search ? <Crumbs path={path} revision={revision} go={navigate} /> : <p role="status" className="con-quiet">{entries.length.toLocaleString('en-IN')} files found</p>}
      {folderSummary ? (
        <div className="con-repo-folder-intro">
          <Folder size={18} aria-hidden="true" />
          <p>{folderSummary}</p>
        </div>
      ) : null}
      <div className={filePath && !search ? 'con-repo-split' : ''}>
        <div className="con-repo-list">
          {entries.length ? <FileList entries={entries} limit={limit} revision={revision} go={navigate} selected={filePath ? path : undefined} /> : <p className="con-quiet">{search ? 'Try a shorter name or a different folder path.' : 'There are no indexed files in this folder.'}</p>}
          {entries.length > limit ? <button type="button" className="ui-btn ui-btn-secondary con-explore-more" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more files and folders</button> : null}
        </div>
        {filePath && !search ? <FileView key={`${path}:${sha}:${line}`} data={data} path={path} revision={revision} line={line} paths={pathSet} go={navigate} /> : null}
      </div>
    </section>
  );
}
