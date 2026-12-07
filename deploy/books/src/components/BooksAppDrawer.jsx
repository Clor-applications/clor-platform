import React, { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, Check, Clock, LayoutGrid, Settings, UserRound, Wallet } from 'lucide-react';
import { hostForApp } from '../../../../packages/platform/appHosts';
import { appAddress } from '../../../../packages/shell/orgUrl';
import { apiFetch } from '../api/http';
import { useFeatures } from '../permissions/useFeatures';
import Popover from './ui/Popover';

const destinations = [
  { id: 'payroll', name: 'Payroll', Icon: Wallet, blurb: 'Salaries, statutory deductions, payslips and the journal they post.' },
  { id: 'people', name: 'People', Icon: UserRound, blurb: 'People, time off, hiring, growth and the workplace.' },
  { id: 'attendance', name: 'Attendance', Icon: Clock, blurb: 'Time clocks, shifts and attendance records.' },
];

function AppMark({ id, Icon }) {
  return <span className={`books-switch-mark books-switch-mark-${id}`}><Icon size={16} aria-hidden="true" /></span>;
}

export function booksAppAddress(id, code, screen = '') {
  const frontDoor = new URL(import.meta.env.VITE_APP_URL || 'https://app.clor.in');
  const host = hostForApp(id);
  const query = new URLSearchParams();
  if (id === 'admin') query.set('app', 'admin');
  if (screen) query.set('open', screen);
  const search = query.size ? `?${query}` : '';
  if (host) return appAddress({ protocol: window.location.protocol, host: window.location.port ? `${host}:${window.location.port}` : host, code, search });
  const appHost = hostForApp(id, frontDoor.hostname);
  if (appHost) return appAddress({ protocol: frontDoor.protocol, host: frontDoor.port ? `${appHost}:${frontDoor.port}` : appHost, code, search });
  query.set('app', id);
  return appAddress({ protocol: frontDoor.protocol, host: frontDoor.host, code, search: `?${query}` });
}

export default function BooksAppDrawer({ company, code, explore }) {
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const { features, loading: featuresLoading } = useFeatures();
  const trigger = useRef(null);
  const triggerId = useId();
  useEffect(() => {
    if (!open) return;
    let live = true;
    const options = { skipWarehouseHeader: true };
    Promise.all([apiFetch('/account/me', options), apiFetch('/billing/subscription', options)])
      .then(([me, billing]) => {
        if (live) setAccess({
          apps: (me.apps || []).filter(id => !billing.restricted || billing.ownedApps?.includes(id)),
          payrollInPlan: !billing.restricted || billing.ownedApps?.includes('payroll'),
        });
      })
      .catch(() => { if (live) setAccess(false); });
    return () => { live = false; };
  }, [open, code, company, attempt]);

  const close = () => { setOpen(false); trigger.current?.focus(); };
  const enabled = id => features[id] && access?.apps?.includes(id);
  const payrollNeedsRole = features.payroll && access?.payrollInPlan && !enabled('payroll');
  const admin = booksAppAddress('admin', code);
  return <>
    <button type="button" id={triggerId} className="books-bar-button books-launcher" ref={trigger}
      onClick={() => { setAccess(null); setOpen(!open); }}
      aria-label="Switch apps" title="Switch apps" aria-haspopup="dialog" aria-expanded={open}>
      <span className="books-launcher-dots" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</span>
    </button>
    {open && <Popover anchorRef={trigger} onClose={() => setOpen(false)} labelledBy={triggerId} minWidth={304} maxWidth={304}>
      <nav aria-label="Company apps" className="books-app-links">
        <button type="button" aria-current="page" onClick={close}>
          <AppMark id="books" Icon={BookOpen} />
          <span><strong>Books</strong><small>Invoices, bills, GST, and a double-entry ledger that balances itself.</small></span>
          <Check size={16} aria-label="Current app" />
        </button>
        {destinations.filter(({ id }) => (id === 'payroll' && payrollNeedsRole) || (enabled(id) && (id !== 'attendance' || explore || !enabled('people')))).map(({ id, name, Icon, blurb }) => {
          const needsRole = id === 'payroll' && payrollNeedsRole;
          return <a key={id} href={booksAppAddress(id, code, needsRole ? 'payrollAccess' : '')} target="_blank" rel="noopener" aria-label={`${needsRole ? 'Payroll access · role required' : name} (opens in a new tab)`} onClick={close}>
            <AppMark id={id} Icon={Icon} /><span><strong>{name}</strong><small>{needsRole ? 'Ask an administrator for a role with Payroll access.' : blurb}</small></span>
          </a>;
        })}
        {(access === null || (featuresLoading && access)) && <p role="status">Loading apps…</p>}
        {access === false && <p role="status">Couldn’t load your other apps. <button type="button" className="ui-link" onClick={() => { setAccess(null); setAttempt(n => n + 1); }}>Try again</button></p>}
        <hr />
        <a href={booksAppAddress('admin', code, 'apps')} target="_blank" rel="noopener" onClick={close}><AppMark id="more" Icon={LayoutGrid} /><strong>More apps</strong></a>
        <a href={admin} target="_blank" rel="noopener" aria-label="Admin Centre (opens in a new tab)" onClick={close}><AppMark id="admin" Icon={Settings} /><strong>Admin Centre</strong></a>
      </nav>
    </Popover>}
  </>;
}
