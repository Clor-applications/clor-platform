import { demoReturnPath } from './trialQuoteRoute';
import { ShieldCheck } from '@ui/components/ui/navEmoji';
import { ProductIconProvider } from '@ui/components/ui/product-icons/ProductIcons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, KeyRound, LogOut, Menu, X } from '@ui/components/ui/lineIcons';
import QRCode from 'qrcode';
import { Menu as ProfileMenu, MenuItem, MenuPanel, MenuTrigger } from '@ui/components/ui/Menu';
import { PageIconContext } from '../../apps/admin/src/screens/pageIcon';

import { AppLogo } from '@ui/components/brand';
import Toaster from '@ui/components/ui/Toaster';
import '../../apps/admin/src/screens/workspace.css';
import './ops.css';
import './ai.css';
import { useSession } from '../shell/session';
import ForgotPassword from '../shell/ForgotPassword';
import LegalPage from '../shell/legal/LegalPage';
import { useLegalRoute } from '../shell/legal/useLegalRoute';
import SignIn from '../shell/SignIn';
import GatePage from '../shell/GatePage';
import { NAV, RAIL, SCREENS, parseRoute, routeHash } from './opsRoutes';
import { OpsSearch } from './OpsSearch';
import { ROLE, errorWords } from './kit';
import { opsEnableTwoFactor, opsHome, opsMe, opsMySupportGrants, opsStartTwoFactor } from './api';
import { ConsoleGrant, consoleGrantState } from './ConsoleGrant';
import { confirmLeave, hasUnsaved } from '@platform/unsaved';
import { confirmDialog } from '@ui/components/ui/notify';
import { Button } from '@ui/components/ui/Primitives';

/* Leaving a page with unsaved edits (a price-book draft): Stay is the main button, so a stray click loses nothing. */
const askLeave = () =>
  confirmDialog({ title: 'Leave without saving?', message: 'Your changes on this page have not been saved.', confirmLabel: 'Leave', cancelLabel: 'Stay', stayFirst: true });

/**
 * The CLOR operator console (W-8.2; roadmap items 13 and 14), at ops.clor.in
 * (or /ops on any CLOR host). CLOR staff only: the server refuses anybody
 * else and any operator without an authenticator, asks for a fresh code
 * before every change, and enforces each staff member's role.
 *
 * What it shows is account metadata — owners, companies, apps, plan, sign-in
 * dates — never a customer's books, people or payroll.
 *
 * Every staff job is a screen here, in plain words: no commands, scripts or
 * settings files. Deploys and database changes stay with engineering.
 */

/* ----------------------------------------------------------------- frame */
/* On ops.clor.in the customer workspace is another host; on /ops (local) it is this one. */
const OPS_HOST = typeof window !== 'undefined' && window.location.hostname.split('.')[0] === 'ops';
const WORKSPACE_URL = OPS_HOST ? 'https://app.clor.in' : '/';

/**
 * An operator without an authenticator sets one up here, rather than being
 * sent to a company's profile page they may not have. Scan, type a code back,
 * keep the recovery codes; then the console opens.
 */
function EnrolAuthenticator({ onDone }) {
  const [setup, setSetup] = useState(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorWords(e, 'set up the authenticator'));
    } finally {
      setBusy(false);
    }
  };
  /* The password first, so a stolen session cannot put someone else's authenticator on the console. */
  const begin = (e) => {
    e.preventDefault();
    act(async () => {
      const r = await opsStartTwoFactor(password);
      setPassword('');
      setSetup(r);
      setQr(await QRCode.toDataURL(r.uri, { margin: 1, width: 192 }));
    });
  };
  const confirm = (e) => {
    e.preventDefault();
    act(async () => {
      const r = await opsEnableTwoFactor(code.trim());
      setCodes(r.recoveryCodes);
      setSetup(null);
    });
  };

  if (codes) {
    return (
      <div className="ops-enrol">
        <p className="ws-card-blurb">Your authenticator is on. These recovery codes each work once if you lose your phone. Keep them somewhere safe; they are not shown again.</p>
        <div className="ops-enrol-codes">
          {codes.map((c) => <span key={c} className="ui-mono">{c}</span>)}
        </div>
        <button type="button" className="ws-btn ws-btn--primary" onClick={onDone}>I have saved them. Open the console</button>
      </div>
    );
  }
  return (
    <div className="ops-enrol">
      <p className="ws-card-blurb">CLOR staff sign in with a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password). Set one up now; it takes a minute.</p>
      {setup ? (
        <form onSubmit={confirm} className="ops-enrol-scan">
          {qr ? <img src={qr} alt="QR code to scan with your authenticator app" width={192} height={192} /> : null}
          <div className="ops-enrol-steps">
            <p>Scan this with your authenticator app, then type the six-digit code it shows.</p>
            <p className="ws-card-blurb">Can’t scan? Enter this key: <span className="ui-mono" style={{ wordBreak: 'break-all' }}>{setup.secret}</span></p>
            <div className="flex gap-2">
              <input className="ui-input ui-num w-36 text-center tracking-widest" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" aria-label="Code from the app" value={code} onChange={(e) => { setCode(e.target.value); setError(''); }} autoFocus />
              <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={code.trim().length !== 6} type="submit">Turn on</Button>
            </div>
          </div>
        </form>
      ) : (
        <form onSubmit={begin} className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Your password</span>
            <input type="password" className="ui-input" autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} required />
          </label>
          <button type="submit" className="ws-btn ws-btn--primary" disabled={busy || !password}>
            <KeyRound size={16} aria-hidden="true" /> Set up an authenticator app
          </button>
        </form>
      )}
      {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
    </div>
  );
}

function Console({ onForgot }) {
  const { user, signOut } = useSession();
  const [me, setMe] = useState(null);
  const [refused, setRefused] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [reload, setReload] = useState(0);

  /* The Ops portal theme (forest, R&D 14 Nov 2026): rnd.css keys it off <html data-portal="ops">. */
  useEffect(() => {
    document.documentElement.setAttribute('data-portal', 'ops');
    return () => document.documentElement.removeAttribute('data-portal');
  }, []);

  /* Signing in can leave a company's address behind (/o/CLOR-…); the console has no such pages. */
  useEffect(() => {
    if (/^\/o\//.test(window.location.pathname)) window.history.replaceState({}, '', `${OPS_HOST ? '/' : '/ops'}${window.location.hash}`);
  }, []);

  // A session change remounts this gate. A role change also retires the entire
  // workspace, including in-memory searches, open dialogs and pending reads.
  useEffect(() => {
    let live = true;
    let confirmed = false;
    let lastFocus = -Infinity;
    let request = 0;
    const check = async () => {
      const id = ++request;
      try {
        const staff = await opsMe();
        if (!live || request !== id) return;
        if (!user.id || staff?.user?.id !== user.id || !Object.hasOwn(ROLE, staff.role)) {
          confirmed = false;
          setMe(null);
          setRefused({ message: 'Ops could not confirm your staff account. Try again or sign out and use your own staff sign-in.' });
          return;
        }
        confirmed = true;
        setRefused(null);
        setMe(staff);
      } catch (e) {
        if (!live || request !== id) return;
        confirmed = false;
        const code = e?.code || e?.data?.code;
        const notStaff = code === 'OPERATOR_ONLY' || (e?.status === 403 && !code);
        // A temporary connection failure hides the workspace, preserving drafts.
        // A staff refusal or account change must discard them immediately.
        if (notStaff || code === 'TWO_FACTOR_SETUP_REQUIRED' || (e?.status >= 400 && e.status < 500)) setMe(null);
        setRefused({ code, notStaff, message: errorWords(e, 'open the staff console') });
      } finally {
        if (live && request === id) setRetrying(false);
      }
    };
    const onFocus = () => {
      if (!confirmed || Date.now() - lastFocus < 2000) return;
      lastFocus = Date.now();
      check();
    };
    check();
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [user, reload]);

  useEffect(() => {
    if (!me || refused) document.title = 'CLOR Ops';
  }, [me, refused]);

  let gate = null;
  if (refused) {
    const needsCode = refused.code === 'TWO_FACTOR_SETUP_REQUIRED';
    const failed = !needsCode && !refused.notStaff;
    const again = () => {
      if (me) setRetrying(true);
      else setRefused(null);
      setReload(n => n + 1);
    };
    /* A stop before the console is a gate page like every other (owner, 15 Nov 2026): GatePage's frame. */
    gate = (
      <GatePage
        icon={ShieldCheck}
        tone={needsCode ? undefined : 'alert'}
        title={me ? 'Check your staff access' : needsCode ? 'Set up your authenticator' : failed ? 'The staff console did not open' : 'This page is for CLOR staff'}
        subtitle={me ? 'Ops could not refresh your access. Your work is hidden. Keep this tab open and try again with the same account.' : needsCode ? undefined : refused.message}
        who={user?.email || user?.fullName}
        onSignOut={signOut}
      >
        {needsCode ? <EnrolAuthenticator onDone={again} /> : null}
        {failed ? (
          <p>
            <button type="button" className="ws-btn ws-btn--primary" onClick={again} disabled={retrying}>{retrying ? 'Checking access…' : 'Try again'}</button>
          </p>
        ) : (
          <p>
            <a className="ui-link" href={WORKSPACE_URL}>Go to your workspace</a>
            {refused.notStaff ? <button type="button" className="ui-link ml-3" onClick={onForgot}>Forgot staff password?</button> : null}
          </p>
        )}
      </GatePage>
    );
  }

  if (!me) return gate || <p className="ws-card-blurb" role="status" style={{ padding: 24 }}>Loading…</p>;
  return <>
    {gate}
    <React.Activity mode={refused ? 'hidden' : 'visible'}>
      <StaffWorkspace key={me.role} me={me} signOut={signOut} />
    </React.Activity>
  </>;
}

function StaffWorkspace({ me, signOut }) {
  const [route, setRoute] = useState(() => parseRoute(typeof window !== 'undefined' ? window.location.hash : ''));
  const [menuOpen, setMenuOpen] = useState(false);
  const [grantState, setGrantState] = useState(consoleGrantState);
  const [counts, setCounts] = useState({});
  const [views] = useState(() => new Map());

  /* Back or a typed address over unsaved edits (a price-book draft) asks first; Stay puts the address back. */
  const routeRef = useRef(route);
  useEffect(() => { routeRef.current = route; }, [route]);
  useEffect(() => {
    const onHash = async () => {
      const next = parseRoute(window.location.hash);
      if (hasUnsaved() && !(await confirmLeave(askLeave))) {
        window.history.pushState(null, '', routeHash(routeRef.current));
        return;
      }
      setRoute(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /*
   * The counts in the menu are work waiting, not totals: open tickets, new demo requests, open alerts and
   * access requests not yet answered. Read once when the console opens, not on every page. Either may fail
   * (a role that cannot see it); the menu simply shows none.
   */
  /* Read again after a change (a confirm went through: `ops:changed`) and when staff come back to the tab. */
  const [countsTick, setCountsTick] = useState(0);
  useEffect(() => {
    const changed = () => setCountsTick((n) => n + 1);
    window.addEventListener('ops:changed', changed);
    return () => window.removeEventListener('ops:changed', changed);
  }, []);
  useEffect(() => {
    if (!me) return;
    let live = true;
    opsHome()
      .then((h) => live && setCounts((c) => ({ ...c, tickets: h?.ticketsOpen || 0, demos: h?.newDemos || 0, alerts: h?.alertsOpen || 0, approvals: h?.approvalsWaiting || 0 })))
      .catch(() => {});
    opsMySupportGrants()
      .then((r) => live && setCounts((c) => ({ ...c, access: (r?.grants || []).filter((g) => g.state === 'PENDING').length })))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [me, countsTick]);

  /* A new page puts the keyboard and the screen reader at its top, not back in the menu (WCAG 2.4.3). */
  const pageRef = useRef(null);
  const mainRef = useRef(null);
  const menuButton = useRef(null);
  const menu = useRef(null);
  const dismissMenu = () => {
    setMenuOpen(false);
    menuButton.current?.focus();
  };
  const shown = useRef('');
  useEffect(() => {
    const at = `${route.page}/${route.id}`;
    if (shown.current && shown.current !== at) mainRef.current?.focus({ preventScroll: true });
    shown.current = at;
  }, [route.page, route.id]);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const selected = menu.current?.querySelector('[aria-current="page"]') || menu.current?.querySelector('button');
    selected?.focus();
    const onKey = (e) => e.key === 'Escape' && dismissMenu();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const go = useCallback((page, params = {}, id = '', tab = '', replace = false) => {
    const move = () => {
      const from = parseRoute(window.location.hash);
      const origin = window.history.state?.demoOrigin;
      const returning = page === 'demos' && id && from.page === 'demoPricing' && from.params.request === id
        && origin?.id === id && origin.user === me.user.id && origin.role === me.role;
      const state = page === 'demoPricing' && from.page === 'demos' && from.id && params.request === from.id
        ? { demoOrigin: { user: me.user.id, role: me.role, id: from.id, params: demoReturnPath(from.params) } } : null;
      const hash = routeHash({ page, id, tab, params: returning ? { ...origin.params, ...params } : params });
      // A dashboard count or service alert opens its own results. Back from a record restores the list.
      if (!id && !from.id && (params.status || params.tag || from.page === 'home')) views.delete(page);
      if (menu.current?.contains(document.activeElement)) mainRef.current?.focus({ preventScroll: true });
      if (replace || hash === window.location.hash) window.history.replaceState(state, '', hash);
      else window.history.pushState(state, '', hash);
      setRoute(parseRoute(hash));
      setMenuOpen(false);
      if (!replace) window.scrollTo(0, 0);
    };
    /* Over unsaved edits (a price-book draft) the menu, search and links ask first. */
    if (!hasUnsaved()) return move();
    return confirmLeave(askLeave).then((ok) => (ok ? move() : undefined));
  }, [views, me.user.id, me.role]);

  const allowed = ([key, , , only]) => Boolean(SCREENS[key]) && (!only || me?.role === only);
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter((g) => g.items.length);
  const has = (key) => groups.some((g) => g.items.some(([k]) => k === key));
  const page = has(route.page) ? route.page : 'home';
  const Screen = SCREENS[page];
  const group = groups.find(g => g.items.some(([key]) => key === page));
  // Use the permitted menu label only. A link can include private customer and request details.
  const item = group?.items.find(([key]) => key === page);
  const pageLabel = !grantState ? item?.[1] : '';
  useEffect(() => {
    document.title = pageLabel ? pageLabel + ' · CLOR Ops' : 'CLOR Ops';
  }, [pageLabel]);

  /* Arrived from the Engineering Console's "Sign in with CLOR": confirm, then go back there with a pass. */
  if (grantState) return <ConsoleGrant state={grantState} me={me} onCancel={() => { setGrantState(''); try { window.history.replaceState(null, '', window.location.pathname + window.location.hash); } catch { /* no history */ } }} />;

  const section = group?.rail || 'overview';
  const pageIcon = item?.[2];
  const firstOf = (rail) => groups.find((g) => g.rail === rail)?.items[0]?.[0];
  const sectionName = RAIL.find(([k]) => k === section)?.[1] || 'Ops';
  const roleName = ROLE[me.role] || me.role;
  const name = me.user?.fullName || me.user?.email || 'You';
  return (
    <>
    <div className="ops" ref={pageRef}>
      <a href="#ops-main" className="ops-skip" onClick={(event) => { event.preventDefault(); setMenuOpen(false); mainRef.current?.focus(); }}>Skip to main content</a>
      {/* Always drawn, never closable: whoever is looking knows this is the staff console and that every change is on the record. */}
      <div className="ops-staffbar" role="note" aria-label="Staff console">
        <span className="ops-staffbar-pill">Staff</span>
        <span>CLOR Ops · <span className="ops-wide-note">internal · </span>every action is logged<span className="ops-wide-note"> with your name and a reason</span></span>
      </div>
      {/* The bar runs the full width with the CLOR logo at its head; the rail and the panel start under it (owner, 17 Nov 2026). */}
      <header className="ops-bar-top">
        <button type="button" ref={menuButton} aria-controls="ops-navigation" className="ui-icon-btn ops-menu-btn" aria-label={menuOpen ? 'Close menu' : 'Menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
          {menuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
        </button>
        <button type="button" className="ops-brand" aria-label="CLOR Ops: open Overview" onClick={() => go('home')}>
          <AppLogo appId="ops" name="Ops" height={36} tone="light" decorative />
        </button>
        <OpsSearch go={go} />
        {has('alerts') ? (
          <button type="button" className="ops-round-btn" aria-label="Alerts" title="Alerts" onClick={() => go('alerts')}>
            <Bell size={18} aria-hidden="true" />
          </button>
        ) : null}
        <Avatar name={name} role={roleName} signOut={signOut} />
      </header>
      <div className="ops-frame">
        <nav className="ops-rail" aria-label="Sections">
          {RAIL.filter(([k]) => firstOf(k)).map(([k, label, Icon, shortLabel]) => (
            <button key={k} type="button" className="ops-rail-btn" aria-label={label} title={label} data-current={section === k || undefined} aria-current={section === k ? 'true' : undefined} onClick={() => go(firstOf(k))}>
              <Icon size={24} aria-hidden="true" />
              <span>{shortLabel || label}</span>
            </button>
          ))}
        </nav>
        <nav ref={menu} id="ops-navigation" className="ops-side" data-open={menuOpen || undefined} aria-label="Staff console">
          <div className="ops-side-scroll">
            <div className="ops-side-head">
              <span className="ops-side-title">{sectionName}</span>
            </div>
            {groups.map((g, i) => (
              /* Only the open section's groups show beside the rail; the phone sheet, which has no rail, shows them all (ops.css). */
              <div key={g.label || i} className="ops-group" data-rail={g.rail} data-here={g.rail === section || undefined}>
                {g.label ? <span className="ops-group-label">{g.label}</span> : null}
                {g.items.map(([k, label, Icon]) => (
                  <button key={k} type="button" className="ops-nav-item" aria-current={page === k ? 'page' : undefined} onClick={() => go(k)}>
                    <Icon size={20} aria-hidden="true" />
                    <span className="ops-nav-label">{label}</span>
                    {counts[k] ? <span className="ops-nav-count">{counts[k].toLocaleString('en-IN')}</span> : null}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </nav>
        {menuOpen ? <button type="button" className="ops-scrim" aria-label="Close menu" onClick={dismissMenu} /> : null}
        <main id="ops-main" ref={mainRef} tabIndex={-1} className="ws ops-main">
          <div className="ws-inner">
            {page !== route.page && <div className="ws-notice" role="status">
              {route.page === 'staff'
                ? 'Only an Ops owner can manage staff. Ask an owner to review the access you need.'
                : 'This Ops link is unavailable. Choose a page from the menu or ask the sender for an updated link.'}{' '}
              <button type="button" className="ui-link" onClick={() => go('home', {}, '', '', true)}>Dismiss notice</button>
            </div>}
            <PageIconContext.Provider value={pageIcon}>
              <Screen key={`${page}/${route.id}`} route={page === route.page ? route : { page, id: '', tab: '', params: {} }} go={go} has={has} me={me} views={views} />
            </PageIconContext.Provider>
          </div>
        </main>
      </div>
    </div>
    <Toaster backgroundRef={pageRef} />
    </>
  );
}

/** The person signed in: their initials, and a small menu with their name, role and Sign out. */
function Avatar({ name, role, signOut }) {
  const initials = String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const label = `${name} · ${role}`;
  return (
    <div className="ops-avatar-box">
      <ProfileMenu>
        <MenuTrigger className="ops-avatar" aria-label={`${initials} · ${label}`} title={label}>
          {initials}
        </MenuTrigger>
        <MenuPanel className="ops-avatar-menu" align="end" sideOffset={8} width="min(16rem, calc(100vw - 2rem))">
          <p className="ops-avatar-who">
            <strong>{name}</strong>
            <span>{role}</span>
          </p>
          <MenuItem className="ops-avatar-item" onSelect={signOut}>
            <LogOut size={16} aria-hidden="true" /> Sign out
          </MenuItem>
        </MenuPanel>
      </ProfileMenu>
    </div>
  );
}

export default function OpsConsole() {
  return (
    <ProductIconProvider appId="ops">
      <OpsScreens />
    </ProductIconProvider>
  );
}

function OpsScreens() {
  const { user, restoring } = useSession();
  const legalDoc = useLegalRoute();
  const [recovering, setRecovering] = useState(() => /^\/ops\/forgot-password\/?$/.test(window.location.pathname));
  const showRecovery = (show) => {
    const path = show ? '/ops/forgot-password' : '/ops';
    window.history.replaceState(null, '', path + window.location.search + window.location.hash);
    setRecovering(show);
  };
  const goHome = () => (window.location.href = 'https://clor.in');
  useEffect(() => {
    if (legalDoc) return;
    if (recovering) document.title = 'Password recovery · CLOR Ops';
    else if (restoring) document.title = 'CLOR Ops';
    else if (!user) document.title = 'Sign in · CLOR Ops';
  }, [legalDoc, recovering, restoring, user]);

  if (legalDoc) return <LegalPage doc={legalDoc} />;
  if (recovering) return <ForgotPassword onHome={goHome} onSignIn={() => showRecovery(false)} />;
  if (restoring) return null;
  if (!user) {
    return (
      <SignIn
        door="ops"
        subtitle="CLOR staff sign in here with an authenticator."
        onHome={goHome}
        onForgot={() => showRecovery(true)}
      />
    );
  }
  return <Console key={user.id} onForgot={() => showRecovery(true)} />;
}
