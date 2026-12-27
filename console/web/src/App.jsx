import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Activity, Bell, BookOpen, Compass, History, House, PanelsTopLeft, GitPullRequest, KeyRound, ListChecks, LogOut, Menu, Plug, Rocket, Stethoscope, Users } from 'lucide-react';

import ClorMark from '@ui/components/brand/ClorMark';

import { api, watchConsoleAccess } from './api';
import AccessNotice from './AccessNotice';
import { GuardProvider, Loading, Notice } from './kit';
import OperatorGuide from './OperatorGuide';
import DeveloperHome from './DeveloperHome';
import Gate from './Gate';
import Enrol from './Enrol';
import Notifications, { useNotifications } from './Notifications';
import SignIn from './SignIn';
import SignInCode from './SignInCode';

const AgentSkills = React.lazy(() => import('./AgentSkills'));
const Audit = React.lazy(() => import('./Audit'));
const Control = React.lazy(() => import('./Control'));
const Explore = React.lazy(() => import('./Explore'));
const Integrations = React.lazy(() => import('./Integrations'));
const Knowledge = React.lazy(() => import('./Knowledge'));
const Members = React.lazy(() => import('./Members'));
const Monitoring = React.lazy(() => import('./Monitoring'));
const Overview = React.lazy(() => import('./Overview'));
const Pulls = React.lazy(() => import('./Pulls'));
const ReleaseHealth = React.lazy(() => import('./ReleaseHealth'));
const Releases = React.lazy(() => import('./Releases'));
const ChangeTimeline = React.lazy(() => import('./ChangeTimeline'));
const YourSignIn = React.lazy(() => import('./YourSignIn'));

const SCREENS = [
  { path: '/', label: 'Daily overview', group: 'Daily work', icon: House, screen: DeveloperHome },
  { path: '/control', label: 'Platform control', icon: PanelsTopLeft, screen: Control },
  { path: '/notifications', label: 'Notifications', icon: Bell, screen: Notifications },
  { path: '/monitoring', label: 'Monitoring & fixes', icon: Stethoscope, screen: Monitoring },
  { path: '/explore', label: 'Explore', group: 'Tools and help', icon: Compass, screen: Explore },
  { path: '/integrations', label: 'Integrations', icon: Plug, screen: Integrations },
  { path: '/agent-skills', label: 'Agent skills', icon: Plug, screen: AgentSkills, hidden: true },
  { path: '/knowledge', label: 'Knowledge base', icon: BookOpen, screen: Knowledge },
  { path: '/releases', label: 'Releases', group: 'Engineering', icon: Rocket, screen: Releases },
  { path: '/pulls', label: 'Pull requests', icon: GitPullRequest, screen: Pulls },
  { path: '/log', label: 'Audit log', group: 'Access and history', icon: ListChecks, screen: Audit },
  { path: '/members', label: 'Members', icon: Users, screen: Members, owner: true },
  { path: '/sign-in', label: 'Your sign-in', icon: KeyRound, screen: YourSignIn },
  { path: '/overview', label: 'Overview', icon: Activity, screen: Overview, hidden: true },
  { path: '/timeline', label: 'Change timeline', icon: History, screen: ChangeTimeline, hidden: true },
  { path: '/release-health', label: 'Release health', icon: Activity, screen: ReleaseHealth, hidden: true },
];
const ROLE = { OWNER: 'Owner', ENGINEER: 'Engineer', VIEWER: 'Viewer' };
function validAccount(value) {
  return typeof value?.id === 'string' && Boolean(value.id) && Object.hasOwn(ROLE, value.role)
    && typeof value.authenticator === 'boolean' && typeof value.needsCode === 'boolean'
    && (value.authenticator || !value.needsCode);
}

function sameStep(a, b) {
  return a.authenticator === b.authenticator && a.needsCode === b.needsCode;
}

async function readAccount() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    return await api.me(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

function usePath() {
  // Only the path enters browser history. A help search lasts for one navigation.
  const [{ path, knowledgeQuery }, setRoute] = useState(() => ({ path: window.location.pathname + window.location.search }));
  useEffect(() => {
    const on = () => setRoute({ path: window.location.pathname + window.location.search });
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const go = useCallback((to, { knowledgeQuery } = {}) => {
    if (to !== window.location.pathname + window.location.search) window.history.pushState({}, '', to);
    setRoute({ path: to, knowledgeQuery });
    window.scrollTo(0, 0);
  }, []);
  return [path, go, knowledgeQuery];
}

export default function App() {
  const [me, setMe] = useState(undefined);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState('');
  const [interruption, setInterruption] = useState('');
  useLayoutEffect(() => {
    if (me) return watchConsoleAccess(me, setInterruption);
  }, [me]);

  const signOut = async () => {
    if (leaving === 'busy') return;
    setLeaving('busy');
    try {
      const result = await api.signOut();
      if (!result?.ok) throw new Error('Unconfirmed sign-out');
      window.location.replace('/');
    } catch (e) {
      if (e.code === 'ACCOUNT_CHANGED') {
        setInterruption(e.code);
        setLeaving('');
      } else setLeaving('failed');
    }
  };

  const request = useRef(0);
  const load = useCallback(() => {
    const current = ++request.current;
    return readAccount().then(value => {
      if (current !== request.current) return;
      if (validAccount(value)) setMe(value);
      else setError('Could not confirm your account. Check your connection and try again.');
    }, (e) => {
      if (current !== request.current) return;
      if (e.code === 'NOT_A_MEMBER') setInterruption(e.code);
      else if (e.status === 401) setMe(null);
      else if (e.status === 403) setError('This address could not open Console. Use your usual Console address or ask your shift lead for help.');
      else setError(e.message);
    });
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  // A write can succeed even when its reply is lost. Only a fresh account
  // read can advance the sign-in screen. Keep the current key during outages.
  const confirmStep = async (expectedEmail) => {
    const current = ++request.current;
    let account;
    try {
      account = await readAccount();
    } catch (e) {
      if (e.code === 'NOT_A_MEMBER') setInterruption(e.code);
      if (e.status === 401) {
        if (me && (!e.code || e.code === 'SIGN_IN')) setInterruption('SIGN_IN');
        return false;
      }
      throw e;
    }
    if (current !== request.current || !validAccount(account)) throw new Error('Sign-in not confirmed');
    // Until the first /me reply there is no member ID to pin across tabs.
    // Check the password identity before mounting any members-only screen.
    if (!me) {
      const email = account.password?.email;
      if (!expectedEmail || typeof email !== 'string' || !email.trim()) throw new Error('Account not confirmed');
      if (email.trim().toLowerCase() !== expectedEmail.trim().toLowerCase()) {
        setInterruption('ACCOUNT_CHANGED');
        return;
      }
      if (account.via !== 'password') throw new Error('Sign-in method not confirmed');
    }
    if (me && sameStep(me, account)) return false;
    setMe(account);
    return true;
  };

  if (leaving) return <Gate title={leaving === 'busy' ? 'Signing out…' : 'Sign-out could not be confirmed'}>
    {leaving === 'busy' ? <Loading /> : <div className="space-y-5">
      <Notice tone="bad">Your account may still be open. Keep this device with you, check your connection and retry. If this continues, contact a Console owner.</Notice>
      <button type="button" className="ui-btn ui-btn-brand w-full" onClick={signOut}>Retry sign-out</button>
    </div>}
  </Gate>;
  if (interruption) return <AccessNotice reason={interruption} signOut={me ? signOut : undefined} />;
  if (error) return <main className="con-gate"><div className="con-gate-box"><Notice tone="bad">{error}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={() => { setError(''); load(); }}>Try again</button></div></main>;
  if (me === undefined) return <main className="con-gate"><Loading /></main>;
  if (me === null) return <SignIn onDone={confirmStep} />;
  if (!me.authenticator || me.needsCode) {
    const Step = me.authenticator ? SignInCode : Enrol;
    return <><ReturnCheck me={me} onProgress={setMe} /><Step me={me} onDone={confirmStep} onSignOut={signOut} /></>;
  }

  return <SignedInConsole key={me.id} me={me} load={load} signOut={signOut} />;
}

// A stale tab may request a screen from a previous release. Leave the
// navigation usable, and reload the current address to fetch the new build.
class ScreenBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <>
        <Notice tone="bad">Couldn’t open {this.props.label}. Check your connection and reload the page.</Notice>
        <button type="button" className="ui-btn ui-btn-secondary" onClick={() => window.location.reload()}>Reload page</button>
      </>
    );
  }
}

// Recheck on return from another tab without resubmitting the operator's work.
// A temporary outage must not discard an unfinished note or fake a sign-out.
function ReturnCheck({ me, onProgress }) {
  const [status, setStatus] = useState('');
  const active = useRef(null);
  const check = useCallback(async () => {
    if (document.hidden || active.current) return;
    const read = new AbortController();
    active.current = read;
    const timeout = setTimeout(() => read.abort(), 15000);
    setStatus(previous => previous ? 'retrying' : '');
    try {
      const result = await api.me(read.signal);
      if (active.current !== read) return;
      if (!validAccount(result) || result.id !== me.id || result.role !== me.role) setStatus('unavailable');
      else if (sameStep(result, me)) setStatus('');
      else if (onProgress && result.authenticator && !result.needsCode) onProgress(result);
      else setStatus('unavailable');
    } catch {
      if (active.current === read) setStatus('unavailable');
    } finally {
      clearTimeout(timeout);
      if (active.current === read) active.current = null;
    }
  }, [me, onProgress]);

  // Listen before the code field is painted. A quick return from the phone
  // can otherwise land between showing the field and subscribing to focus.
  useLayoutEffect(() => {
    const resume = event => { if (event.persisted) check(); };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', resume);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', resume);
      active.current?.abort();
      active.current = null;
    };
  }, [check]);

  if (!status) return null;
  return <div className="con-access-retry">
    <Notice>We couldn’t check your sign-in when you returned. Check your connection and confirm access before making changes. If this continues, tell your shift lead.</Notice>
    <button type="button" className="ui-btn ui-btn-secondary" disabled={status === 'retrying'} onClick={check}>
      {status === 'retrying' ? 'Checking access…' : 'Check access again'}
    </button>
  </div>;
}

function SignedInConsole({ me, load, signOut }) {
  const [path, go, knowledgeQuery] = usePath();
  const notifications = useNotifications(me.id);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const screens = SCREENS.filter((s) => !s.owner || me.role === 'OWNER');
  const address = path.split('?')[0].replace(/\/+$/, '') || '/';
  const current = screens.find(s => s.path === address);
  const ownerOnly = !current && SCREENS.some(s => s.path === address && s.owner);
  const label = current?.label || (ownerOnly ? 'Owner access needed' : 'Page unavailable');
  const Screen = current?.screen;
  const toggle = useRef(null);
  const main = useRef(null);
  const previous = useRef(address);
  // Move focus with the page change so the first Tab starts inside the new page.
  useLayoutEffect(() => {
    document.querySelector('title')?.replaceChildren(label + ' · CLOR Console');
    if (!current || previous.current !== address) {
      main.current?.focus({ preventScroll: true });
      previous.current = address;
    }
  }, [current, address, label]);
  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const close = (event) => {
      if (event.key !== 'Escape') return;
      setMobileNavOpen(false);
      toggle.current?.focus();
    };
    const onBack = () => setMobileNavOpen(false);
    window.addEventListener('keydown', close);
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('keydown', close);
      window.removeEventListener('popstate', onBack);
    };
  }, [mobileNavOpen]);

  return (
    <GuardProvider>
      <div className="con-shell">
        <a className="con-skip" href="#con-main">Skip to content</a>
        <aside className="con-side">
          <div className="con-brand">
            <ClorMark size={24} />
            <span>Console</span>
          </div>
          <button type="button" className="ui-btn ui-btn-secondary con-mobile-nav-button"
            ref={toggle} aria-expanded={mobileNavOpen} aria-controls="con-navigation" onClick={() => setMobileNavOpen((open) => !open)}>
            <Menu size={16} aria-hidden="true" /> Menu
          </button>
          <nav id="con-navigation" aria-label="Console" data-mobile-open={mobileNavOpen ? 'true' : undefined}>
            <p className="con-menu-account">{me.name} · {ROLE[me.role]}</p>
            <ul className="con-nav">
              {screens.filter((s) => !s.hidden).map((s) => (
                <li key={s.path}>
                  {s.group && <div className="con-nav-group">{s.group}</div>}
                  <a href={s.path} className="con-nav-item" aria-current={s === current ? 'page' : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); setMobileNavOpen(false); if (s === current) main.current?.focus(); go(s.path); }}>
                    <s.icon size={16} aria-hidden="true" />
                    <span>{s.label}</span>
                    {s.path === '/notifications' && notifications.unread > 0 ? <span className="con-notification-count" aria-label={`${notifications.unread} unread`}>{notifications.unread}</span> : null}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="con-who">
            <div className="con-who-text">
              <span className="con-who-name">{me.name}</span>
              <span className="con-quiet">{ROLE[me.role]}</span>
            </div>
            <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={signOut} aria-label="Sign out" title="Sign out"><LogOut size={16} aria-hidden="true" /></button>
          </div>
        </aside>
        <main ref={main} id="con-main" className="con-main" tabIndex={-1}>
          <ReturnCheck me={me} />
          {!current ? <section className="con-access-notice">
            <h1 className="con-title">{label}</h1>
            <Notice>{ownerOnly
              ? 'Only a Console owner can manage staff access. Ask an owner to review the change you need. Never share a password or phone code.'
              : 'This link may be old or incomplete. Ask the sender for the page name, then find it in the menu. Leave private details out of your message.'}</Notice>
            <p>Your current role is {ROLE[me.role]}. Opening this link changed nothing.</p>
            <div className="con-access-choices">
              <button type="button" className="ui-btn ui-btn-brand" onClick={() => go('/')}>Open Daily overview</button>
              <button type="button" className="ui-btn ui-btn-secondary" onClick={() => go('/sign-in')}>Check my sign-in</button>
            </div>
          </section> : <React.Fragment key={current.path}>
            <ScreenBoundary label="the page guide">
              <OperatorGuide current={current} screens={screens} role={me.role} go={go} />
            </ScreenBoundary>
            <ScreenBoundary label={current.label}>
              <React.Suspense fallback={<Loading />}>
                <Screen me={me} go={go} reloadMe={load} notifications={notifications}
                  initialQuery={knowledgeQuery} />
              </React.Suspense>
            </ScreenBoundary>
          </React.Fragment>}
        </main>
      </div>
    </GuardProvider>
  );
}
