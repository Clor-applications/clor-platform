import { colourIcon, tabKeys, goBack, PageTabsContext, appInfo, initials, seatState, openWorkspace } from './workspaceTools';
import { ListSkeleton } from '@ui/components/ui/ListFeedback';
import React from 'react';
import { PageIconContext } from './pageIcon';
import { CountLine } from '@ui/components/ui/CountLine';
import { PageHelpSlot } from '@ui/components/list/PeoplePageLayout';
import { ArrowLeft, ArrowUpRight, ChevronRight, Globe, Smartphone } from '@ui/components/ui/lineIcons';


import Drawer from '@ui/components/ui/Drawer';
import './workspace.css';

/**
 * The Workspace side panel: one width, the Workspace colours and field styles,
 * and the panel's actions in a footer that stays in view under a long form.
 */
export function WsDrawer({ actions = null, widthClass = 'w-[min(40rem,94vw)]', children, ...rest }) {
  return (
    <Drawer widthClass={widthClass} {...rest}>
      <div className="ws ws-drawer">
        {children}
        {actions ? <div className="ws-drawer-foot">{actions}</div> : null}
      </div>
    </Drawer>
  );
}

/* Where a breadcrumb's section name leads: each module's own first page. */
/* The names are the rail's own (apps/admin/manifest.jsx modules), so a crumb never names a section the menu does not have. */
const SECTION_HOME = { Home: 'home', 'Users & access': 'members', Companies: 'companies', Apps: 'apps', Billing: 'billing', Security: 'security', Settings: 'account' };
/* Which tab the keyboard should land on once the next screen has drawn its strip. */
let wantedTab = null;
const wantTab = (key) => { wantedTab = key; };
const takeTab = (key) => {
  if (wantedTab !== key) return false;
  wantedTab = null;
  return true;
};
/** Page head: where you are, what this page is, its one primary action. */
/**
 * `scope="account"` marks a page that covers every company in the account
 * (Companies, Members, Plan…); every other Workspace page acts on the company
 * chosen in the bar, which the bar names.
 */
export function PageHead({ crumbs: ownCrumbs = [], title: ownTitle, description, meta, counts = null, actions, scope, icon: ownIcon = null, tools = null, hiddenTabs = [] }) {
  const menuIcon = React.useContext(PageIconContext);
  const group = React.useContext(PageTabsContext);
  const helpSlot = React.useContext(PageHelpSlot);
  const crumbs = group?.crumbs || ownCrumbs;
  const title = group?.title || ownTitle;
  const titleIcon = ownIcon || group?.icon || menuIcon;
  const section = crumbs[0];
  /* A section's own Overview page is a top: it has nowhere to go back to. */
  const isTop = crumbs.length < 2 || crumbs[crumbs.length - 1] === 'Overview';
  /* One tab alone is no strip at all. */
  const tabs = (group?.tabs || []).filter(([key]) => !hiddenTabs.includes(key));
  /* Changing tab opens another screen, which draws a new strip: put the keyboard back on the tab just chosen. */
  const activeTab = group?.active;
  React.useEffect(() => {
    if (activeTab && takeTab(activeTab)) document.getElementById(`ws-page-tab-${activeTab}`)?.focus();
  }, [activeTab]);
  const openTab = (key) => { wantTab(key); openWorkspace(key); };
  return (
    <>
    <header className="ws-head">
      <div style={{ minWidth: 0 }}>
        {crumbs.length ? (
          <div className="ws-crumbs-row" data-depth={crumbs.length}>
            {isTop ? null : (
              <button type="button" className="ws-back" onClick={() => goBack(SECTION_HOME[section] || 'home')} aria-label="Back" title="Back">
                <ArrowLeft size={16} aria-hidden="true" />
              </button>
            )}
            <nav className="ws-crumbs" aria-label="Breadcrumb">
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1;
                const to = SECTION_HOME[c];
                return (
                  <React.Fragment key={`${c}-${i}`}>
                    {i ? <ChevronRight size={14} aria-hidden="true" /> : null}
                    {!last && to ? (
                      <button type="button" className="ws-crumb-link" onClick={() => openWorkspace(to)}>{c}</button>
                    ) : (
                      <span aria-current={last ? 'page' : undefined}>{c}</span>
                    )}
                  </React.Fragment>
                );
              })}
            </nav>
          </div>
        ) : null}
        <h1 className="ws-title">
          {/* The page's own colour icon, the one its menu item wears (owner, 17 Nov 2026). Decoration: the title says it. */}
          {titleIcon ? React.createElement(titleIcon, { size: 28, className: 'ws-title-ico', 'aria-hidden': true }) : null}
          {title}
          {scope === 'account' ? <span className="ws-scope">All companies</span> : null}
        </h1>
        {/* No caption under the title on any Admin center page (owner, 17 Nov 2026: "remove unwanted captions";
            standing rule since 26 Oct: no page descriptions). Callers may still pass `description`; it is
            kept for screen readers, where a page's one-line purpose helps and costs no space. */}
        {description ? <p className="sr-only">{description}</p> : null}
        {/* The count line sits under the title (DESIGN.md "Page header", 19 Nov 2026; design audit G6). It is
            not a caption: it is the page's totals, so it stays when descriptions are hidden. `meta` stays at the
            side for a page's state ("Unsaved changes"). */}
        {Array.isArray(counts) ? <CountLine items={counts} className="ws-head-count" /> : counts ? <p className="ui-count-line ws-head-count">{counts}</p> : null}
      </div>
      {meta || actions || tools || helpSlot ? (
        <div className="ws-head-side">
          {meta ? <span className="ws-head-meta">{meta}</span> : null}
          {helpSlot ? <span className="people-help-slot" ref={helpSlot} /> : null}
          {tools}
          {actions ? <div className="ws-actions">{actions}</div> : null}
        </div>
      ) : null}
    </header>
    {tabs.length > 1 ? (
      <div className="ws-tabs ws-page-tabs" role="tablist" aria-label={title} onKeyDown={tabKeys(tabs.map(([k]) => k), group.active, openTab, (k) => `ws-page-tab-${k}`)}>
        {tabs.map(([key, label]) => (
          <button key={key} id={`ws-page-tab-${key}`} type="button" role="tab" aria-selected={key === group.active} tabIndex={key === group.active ? 0 : -1} className="ws-tab" onClick={() => { if (key !== group.active) openTab(key); }}>
            {label}
          </button>
        ))}
      </div>
    ) : null}
    </>
  );
}

/**
 * A page part that is still being read: grey bars the shape of what is coming, not the word
 * "Loading…" (audit, 17 Nov 2026). `shape="rows"` for a list or table, `"card"` for a block of
 * facts, `"line"` for one line. The words stay for screen readers.
 */
export function Loading({ shape = 'rows', rows = 4, label = 'Loading…' }) {
  if (shape === 'rows') return <ListSkeleton rows={rows} label={label} />;
  const n = shape === 'line' ? 1 : 3;
  return (
    <div className={`ws-loading ws-loading--${shape}`} role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="ui-skel ws-loading-bar" aria-hidden="true" style={shape === 'card' ? { width: `${[70, 100, 45][i % 3]}%` } : undefined} />
      ))}
    </div>
  );
}

/**
 * Nothing here yet: a colour icon, one plain sentence, and the next step when there is one.
 * `action` is `{ label, onClick }`. A bare sentence left the reader with nowhere to go.
 */
/* `actionNode`: a ready button, for an add that needs a permission check (PermissionButton). */
export function Empty({ icon: Icon = null, children, action = null, actionNode = null, compact = false }) {
  return (
    <div className={`ws-empty${compact ? ' ws-empty--compact' : ''}`}>
      {Icon ? <Icon size={compact ? 28 : 36} aria-hidden="true" /> : null}
      <p>{children}</p>
      {action ? (
        <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={action.onClick}>
          {action.label}
        </button>
      ) : actionNode}
    </div>
  );
}

/** Something could not be read: said plainly where the content would be, with a way to try again. */
export function LoadError({ children = 'This could not be loaded. Try again in a minute.', onRetry = null, retryRef }) {
  return (
    <div className="ws-loaderror" role="alert">
      <span>{children}</span>
      {onRetry ? (
        <button ref={retryRef} type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** A number that matters, as a way in when it has somewhere to go. */
export function Stat({ icon: Icon, tone, label, value, note, onOpen }) {
  const body = (
    <>
      <span className={`ws-tile${tone ? ` ws-tile--${tone}` : ''}`} aria-hidden="true">
        {Icon ? React.createElement(colourIcon(Icon), { size: 22 }) : null}
      </span>
      <span className="ws-stat-label">{label}</span>
      {onOpen ? <ArrowUpRight size={16} aria-hidden="true" className="ws-chev" style={{ opacity: 1 }} /> : <span />}
      <span className="ws-stat-value" style={{ gridColumn: '2 / span 2' }}>{value}</span>
      {note ? <span className="ws-stat-note" title={typeof note === 'string' ? note : undefined} style={{ gridColumn: '2 / span 2' }}>{note}</span> : null}
    </>
  );
  return onOpen ? (
    <button type="button" className="ws-stat" onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className="ws-stat">{body}</div>
  );
}

/** A titled block; `action` is a small link on the right. */
export function Panel({ title, action, children, labelledBy, icon: Icon = null }) {
  const id = labelledBy || `ws-panel-${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <section className="ws-panel" aria-labelledby={id}>
      <div className="ws-panel-head">
        <h2 id={id} className="ws-panel-title">{Icon ? <Icon size={20} className="ws-head-ico" aria-hidden="true" /> : null}{title}</h2>
        {action || null}
      </div>
      {children}
    </section>
  );
}

/** Usage against an allowance; an unlimited allowance says so instead of drawing a bar. */
/*
 * `app` colours the bar in that app's colour (seats); otherwise it takes the first identity colour.
 * `coverage` is a share where full is good (authenticators, permissions granted): no limit warning.
 */
export function Meter({ label, used, limit, app, coverage = false }) {
  const unlimited = limit == null;
  const pct = unlimited ? 0 : Math.min(100, Math.round((Number(used) / Math.max(1, Number(limit))) * 100));
  const tight = !coverage && !unlimited && pct >= 80;
  const info = app ? appInfo(app) : null;
  return (
    <div className="ws-meter" data-tight={tight ? '' : undefined}>
      <div className="ws-meter-row">
        <span>{label}</span>
        <strong>{unlimited ? `${used} · no limit` : `${used} / ${limit}${tight ? (Number(used) > Number(limit) ? ' · over limit' : ' · near limit') : ''}`}</strong>
      </div>
      {unlimited ? null : (
        <div className="ws-meter-bar" role="meter" aria-valuemin={0} aria-valuemax={Number(limit)} aria-valuenow={Number(used)} aria-label={label} style={info ? { '--meter': `var(${info.color})` } : undefined}>
          <span style={{ width: `${pct}%` }} data-tight={pct >= 80 ? '' : undefined} />
        </div>
      )}
    </div>
  );
}

const DEVICE_HUE = [[/Edg\//, 3], [/OPR\//, 5], [/Firefox\//, 4], [/Chrome\//, 1], [/Safari\//, 2], [/curl|wget|python|node|axios|okhttp|postman/i, 6]];
/** A small coloured mark for a sign-in device: phone or browser, tinted by browser. */
export function DeviceMark({ ua = '' }) {
  const u = String(ua);
  const hue = (DEVICE_HUE.find(([re]) => re.test(u)) || [null, 7])[1];
  const Icon = /iPhone|iPad|Android/.test(u) ? Smartphone : Globe;
  return (
    <span className="ws-device-mark" style={{ '--dm': `var(--cat-${hue})` }} aria-hidden="true">
      <Icon size={16} />
    </span>
  );
}

/* ------------------------------------------------------------------ R&D kit
 * README §2–5 (14 Nov 2026): app marks in the app's colour, status pills that
 * always carry a word, KPI tiles, seat meters and initials avatars.
 */

/** An app's square mark: white glyph on the app colour; `off` greys it (not in the plan). */
export function AppMark({ app, size = 24, off = false, title }) {
  const info = appInfo(app);
  const Glyph = info?.glyph;
  const label = title ?? info?.name ?? app;
  return (
    <span
      className="ws-appmark"
      data-off={off || undefined}
      role={label ? 'img' : undefined}
      aria-hidden={label ? undefined : true}
      aria-label={label || undefined}
      title={label}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), borderRadius: size >= 32 ? 8 : 6, ...(info ? { '--app': `var(${info.color})` } : {}) }}
    >
      {Glyph ? <Glyph style={{ width: Math.round(size * 0.6), height: Math.round(size * 0.6) }} aria-hidden="true" /> : <span aria-hidden="true">{info?.text || String(label || '?').charAt(0)}</span>}
    </span>
  );
}

/** A neutral tag with a square in an app's colour: role tags, app tags in tables. */
export function AppTag({ app, children }) {
  const info = appInfo(app);
  return (
    <span className="ws-tag" style={info ? { '--tag': `var(${info.color})` } : undefined}>
      <i aria-hidden="true" />
      {children ?? info?.name ?? app}
    </span>
  );
}

/** State, said in words: tone is ok | warn | danger | neutral. */
export function StatusPill({ tone = 'neutral', children, title }) {
  return (
    <span className={`ws-pill ws-pill--${tone}`} title={title}>
      {children}
    </span>
  );
}

const CAT = ['--cat-1', '--cat-2', '--cat-3', '--cat-4', '--cat-5', '--cat-6', '--cat-7', '--cat-8'];
/** A person's initials on a soft fill, the colour fixed by their name. */
/* `hue="blue"` holds the circle to the page's blue instead of a colour worked out from the name. */
export function Avatar({ name, size, ink = false, hue = null }) {
  const key = String(name || '');
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return (
    <span className="ws-avatar" data-size={size} data-ink={ink || undefined} style={{ '--av': hue === 'blue' ? 'var(--cat-1)' : `var(${CAT[h % CAT.length]})` }} aria-hidden="true">
      {initials(key)}
    </span>
  );
}

/** One app's seats: mark and name, an 8px meter in the app colour with what a seat is, the count and its state. */
export function SeatRow({ app, used, limit, unit = 'users', note }) {
  const info = appInfo(app);
  const state = seatState(used, limit);
  const pct = limit == null ? 0 : Math.min(100, Math.round((Number(used) / Math.max(1, Number(limit))) * 100));
  const label = `${info?.name || app} seats`;
  return (
    <div className="ws-seat">
      <span className="ws-seat-app">
        <AppMark app={app} size={28} />
        {info?.name || app}
      </span>
      <span className="ws-seat-track">
        {limit == null ? null : (
          <span className="ws-meter-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Number(limit)} aria-valuenow={Number(used)} style={info ? { '--meter': `var(${info.color})` } : undefined}>
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
        {note ? <span className="ws-seat-note">{note}</span> : null}
      </span>
      <span className="ws-seat-value" data-state={state}>
        {limit == null ? `${used} ${unit} · no limit` : `${used} / ${limit} ${unit}`}
      </span>
      <span className="ws-seat-state">
        {state === 'over' ? <StatusPill tone="danger">Over limit</StatusPill> : state === 'near' ? <StatusPill tone="warn">Near limit</StatusPill> : <StatusPill tone="ok">OK</StatusPill>}
      </span>
    </div>
  );
}

/* The filter chip moved to the shared UI (design audit G7, 20 Nov 2026); Workspace screens keep importing it from here. */
export { FilterSelect } from '@ui/components/ui/FilterSelect';
