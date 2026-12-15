import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Bell, BookOpen, Compass, History, House, PanelsTopLeft, GitPullRequest, KeyRound, ListChecks, LogOut, Menu, Plug, Rocket, Stethoscope, Users } from 'lucide-react';

import ClorMark from '@ui/components/brand/ClorMark';

import { api } from './api';
import { GuardProvider, Loading, Notice } from './kit';
import AgentSkills from './AgentSkills';
import Audit from './Audit';
import Control from './Control';
import DeveloperHome from './DeveloperHome';
import Enrol from './Enrol';
import Explore from './Explore';
import Integrations from './Integrations';
import Knowledge from './Knowledge';
import Members from './Members';
import Monitoring from './Monitoring';
import Notifications, { useNotifications } from './Notifications';
import Overview from './Overview';
import Pulls from './Pulls';
import ReleaseHealth from './ReleaseHealth';
import Releases from './Releases';
import SignIn from './SignIn';
import SignInCode from './SignInCode';
import ChangeTimeline from './ChangeTimeline';
import YourSignIn from './YourSignIn';

const SCREENS = [
  { path: '/', label: 'Developer Home', icon: House, screen: DeveloperHome },
  { path: '/control', label: 'Platform control', icon: PanelsTopLeft, screen: Control },
  { path: '/notifications', label: 'Notifications', icon: Bell, screen: Notifications },
  { path: '/explore', label: 'Explore', icon: Compass, screen: Explore },
  { path: '/monitoring', label: 'Monitoring & fixes', icon: Stethoscope, screen: Monitoring },
  { path: '/integrations', label: 'Integrations', icon: Plug, screen: Integrations },
  { path: '/agent-skills', label: 'Agent skills', icon: Plug, screen: AgentSkills, hidden: true },
  { path: '/knowledge', label: 'Knowledge base', icon: BookOpen, screen: Knowledge },
  { path: '/releases', label: 'Releases', icon: Rocket, screen: Releases },
  { path: '/pulls', label: 'Pull requests', icon: GitPullRequest, screen: Pulls },
  { path: '/log', label: 'Audit log', icon: ListChecks, screen: Audit },
  { path: '/members', label: 'Members', icon: Users, screen: Members, owner: true },
  { path: '/sign-in', label: 'Your sign-in', icon: KeyRound, screen: YourSignIn },
  { path: '/overview', label: 'Overview', icon: Activity, screen: Overview, hidden: true },
  { path: '/timeline', label: 'Change timeline', icon: History, screen: ChangeTimeline, hidden: true },
  { path: '/release-health', label: 'Release health', icon: Activity, screen: ReleaseHealth, hidden: true },
];
const ROLE = { OWNER: 'Owner', ENGINEER: 'Engineer', VIEWER: 'Viewer' };
function usePath() {
  const [path, setPath] = useState(window.location.pathname + window.location.search);
  useEffect(() => {
    const on = () => setPath(window.location.pathname + window.location.search);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const go = useCallback((to) => {
    window.history.pushState({}, '', to);
    setPath(to);
    window.scrollTo(0, 0);
  }, []);
  return [path, go];
}

export default function App() {
  const [me, setMe] = useState(undefined);
  const [error, setError] = useState('');
  const [path, go] = usePath();

  const load = useCallback(
    () =>
      api.me().then(setMe, (e) => {
        if (e.status === 401 || e.status === 403) setMe(null);
        else setError(e.message);
      }),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <main className="con-gate"><div className="con-gate-box"><Notice tone="bad">{error}</Notice><button type="button" className="ui-btn ui-btn-secondary" onClick={() => { setError(''); load(); }}>Try again</button></div></main>;
  if (me === undefined) return <main className="con-gate"><Loading /></main>;
  if (me === null) return <SignIn onDone={load} />;
  if (!me.authenticator) return <Enrol me={me} onDone={load} />;
  if (me.needsCode) return <SignInCode me={me} onDone={load} />;

  return <SignedInConsole key={me.id} me={me} path={path} go={go} load={load} />;
}

function SignedInConsole({ me, path, go, load }) {
  const notifications = useNotifications(me.id);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const screens = SCREENS.filter((s) => !s.owner || me.role === 'OWNER');
  const current = screens.find((s) => s.path === path.split('?')[0]) || screens[0];
  const Screen = current.screen;
  const signOut = () => api.signOut().finally(() => window.location.assign('/'));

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
            aria-expanded={mobileNavOpen} aria-controls="con-navigation" onClick={() => setMobileNavOpen((open) => !open)}>
            <Menu size={16} aria-hidden="true" /> Menu
          </button>
          <nav id="con-navigation" aria-label="Console" data-mobile-open={mobileNavOpen ? 'true' : undefined}>
            <ul className="con-nav">
              {screens.filter((s) => !s.hidden).map((s) => (
                <li key={s.path}>
                  <a href={s.path} className="con-nav-item" aria-current={s === current ? 'page' : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); setMobileNavOpen(false); go(s.path); }}>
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
        <main id="con-main" className="con-main" tabIndex={-1}>
          <Screen me={me} go={go} reloadMe={load} notifications={notifications} />
        </main>
      </div>
    </GuardProvider>
  );
}
