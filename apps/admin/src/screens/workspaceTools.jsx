import React from 'react';
import { emoji } from '@ui/components/ui/emoji';
import { Bell, CalendarDays, Mail, MessageCircle, Settings, TriangleAlert, UserPlus, UserRound, Users, UsersRound } from '@ui/components/ui/lineIcons';
import { BookOpen, Briefcase, Building, Building2, Clock, CreditCard, Database, FileText, Flag, History, House, Inbox, LayoutGrid, Library, Lightbulb, Receipt, Shield, ShieldCheck, Timer, Wallet, Zap } from 'lucide-react';
import { requestOpenScreen } from '@platform/context';
import { confirmDialog } from '@ui/components/ui/notify';

/**
 * The Workspace's page kit (redesign W-R2): one page head, stat, panel and
 * meter, so every Workspace page is built from the same few pieces. Icons are
 * Lucide, the one family (redesign §7).
 */
export const ICON = {
  /* Products, as clor.in names them, each its own app tile's mark: the same glyphs as the app manifests. */
  home: House,
  inbox: Inbox,
  company: Building,
  companies: Building2,
  people: Users,
  team: UsersRound,
  person: UserRound,
  invite: UserPlus,
  mail: Mail,
  security: Shield,
  secure: ShieldCheck,
  history: History,
  plan: Receipt,
  payments: CreditCard,
  data: Database,
  apps: LayoutGrid,
  settings: Settings,
  alert: Bell,
  automation: Zap,
  warning: TriangleAlert,
  help: Lightbulb,
  guide: FileText,
  library: Library,
  chat: MessageCircle,
  accounting: BookOpen,
  payroll: Wallet,
  people_app: UserRound,
  attendance: Clock,
  projects: Briefcase,
  timesheet: CalendarDays,
};

/* Metrics and attention rows use the same destination artwork as the navigation. */
const COLOUR_ICON = new Map([
  [ICON.warning, emoji('warning')],
  [ICON.alert, emoji('bell')],
  [ICON.secure, emoji('locked')],
  [ICON.security, emoji('shield')],
  [ICON.people, emoji('busts-in-silhouette')],
  [ICON.team, emoji('busts-in-silhouette')],
  [ICON.person, emoji('bust-in-silhouette')],
  [ICON.invite, emoji('envelope-with-arrow')],
  [ICON.mail, emoji('envelope')],
  [ICON.inbox, emoji('inbox-tray')],
  [ICON.history, emoji('counterclockwise-arrows-button')],
  [ICON.settings, emoji('gear')],
  [ICON.plan, emoji('receipt')],
  [ICON.companies, emoji('classical-building')],
  [ICON.company, emoji('office-building')],
  [ICON.chat, emoji('speech-balloon')],
  [ICON.data, emoji('puzzle-piece')],
]);

/** The colour twin of a line icon, or the icon itself when it has none. */
export const colourIcon = (Icon) => COLOUR_ICON.get(Icon) || Icon;

/**
 * A panel's own Cancel button skips the drawer's guard (it closes by state, not through the drawer):
 * it asks the same question first, in the same words, when there are edits. Resolves true to close.
 */
export const askDiscard = (dirty) => (dirty
  ? confirmDialog({ title: 'Discard your changes?', message: 'What you entered here has not been saved.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', stayFirst: true })
  : Promise.resolve(true));

/**
 * Arrow keys, Home and End for a row of real tabs (role="tab"): the next tab is chosen and focused,
 * as WAI-ARIA tabs expect. `ids(k)` names a tab's element id.
 */
export function tabKeys(keys, current, choose, ids) {
  return (e) => {
    const i = keys.indexOf(current);
    const to = e.key === 'ArrowRight' ? (i + 1) % keys.length : e.key === 'ArrowLeft' ? (i - 1 + keys.length) % keys.length : e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    choose(keys[to]);
    document.getElementById(ids(keys[to]))?.focus();
  };
}

/** A product's icon, by app id. */
export const productIcon = (id) => ICON[id === 'people' ? 'people_app' : id] || ICON.apps;

export const openWorkspace = (screen) => requestOpenScreen(screen);

/**
 * Back to wherever the person came from. The Workspace records each page in
 * the browser history, so history.back() returns exactly there; arriving
 * from a link (no history in this tab) falls back to the section's own page.
 */
export function goBack(fallback = 'home') {
  if (window.history.length > 1) window.history.back();
  else openWorkspace(fallback);
}

/**
 * Pages that became tabs of one page (docs/admin-center/structure-proposal-2026-11-29.md, step 2). Each tab is
 * still its own screen with its own address, so links, search and Back keep working; the page head shows the
 * shared title and the tab strip. `tabbedPage(group, key, Screen)` wraps a screen as the tab `key` of `group`.
 */
export const PageTabsContext = React.createContext(null);

export function tabbedPage(group, active, Screen) {
  const Tabbed = (props) => {
    /* Only the tabs this person may open (the shell passes the screens their permissions leave them). */
    const allowed = Array.isArray(props.navItems) && props.navItems.length ? new Set(props.navItems.map((n) => n.key)) : null;
    const tabs = group.tabs.filter(([key]) => key === active || !allowed || allowed.has(key));
    return (
      <PageTabsContext.Provider value={{ ...group, tabs, active }}>
        <Screen {...props} />
      </PageTabsContext.Provider>
    );
  };
  Tabbed.displayName = `Tabbed(${active})`;
  return Tabbed;
}

/** A session's device in words — "Chrome on Mac" — from its user agent; "Script or API client" for curl and the like. */
export function device(ua = '') {
  const u = String(ua);
  if (!u) return 'Unknown device';
  if (/curl|wget|python|node|axios|okhttp|postman/i.test(u)) return 'Script or API client';
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

/** An address as people read it: the IPv4 inside an IPv6 wrapper, plain. */
export const ipText = (v) => (v ? String(v).replace(/^::ffff:/i, '') : '');

/** "3 hours ago" from a date, in words. */
export function ago(d) {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const days = Math.round(h / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** Every CLOR app the Workspace speaks of: its name, its identity colour token and its mark. */
export const APP_INFO = {
  accounting: { name: 'Books', color: '--app-accounting', glyph: BookOpen },
  people: { name: 'People', color: '--app-people', glyph: UserRound },
  payroll: { name: 'Payroll', color: '--app-payroll', glyph: Wallet },
  attendance: { name: 'Attendance', color: '--app-attendance', glyph: Clock },
  projects: { name: 'Projects', color: '--app-projects', glyph: Flag },
  timesheet: { name: 'Timesheet', color: '--app-timesheet', glyph: Timer },
};

/* Older ids for the same apps. */
const APP_ALIAS = { books: 'accounting', hr: 'people', time: 'attendance', clortime: 'attendance' };

export const appInfo = (id) => APP_INFO[APP_ALIAS[id] || id] || null;

export const appName = (id) => appInfo(id)?.name || (id ? String(id).charAt(0).toUpperCase() + String(id).slice(1) : '');

/** Initials from a name or an email. */
export const initials = (name = '') => {
  const words = String(name).replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
};

/** Where a seat count stands: near at 90%, over past the limit. */
export const seatState = (used, limit) => (limit == null ? 'ok' : Number(used) > Number(limit) ? 'over' : Number(used) / Math.max(1, Number(limit)) >= 0.9 ? 'near' : 'ok');
