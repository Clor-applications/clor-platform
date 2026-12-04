import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Grid2X2 } from 'lucide-react';
import adminMark from '../../../../docs/brand/apps/clor-admin-centre-primary.svg?url';
import peopleMark from '../../../../docs/brand/apps/clor-people-primary.svg?url';
import attendanceMark from '../../../../docs/brand/apps/clor-attendance-primary.svg?url';
import payrollMark from '../../../../docs/brand/apps/clor-payroll-primary.svg?url';
import { hostForApp } from '../../../../packages/platform/appHosts';
import { appAddress } from '../../../../packages/shell/orgUrl';
import { apiFetch } from '../api/http';
import { useFeatures } from '../permissions/useFeatures';
import Drawer from './ui/Drawer';
import BooksLogo from './BooksLogo';

const destinations = [
  { id: 'admin', name: 'Admin Centre', mark: adminMark },
  { id: 'people', name: 'People', mark: peopleMark },
  { id: 'attendance', name: 'Attendance', mark: attendanceMark },
  { id: 'payroll', name: 'Payroll', mark: payrollMark },
];

function address(id, code) {
  const frontDoor = new URL(import.meta.env.VITE_APP_URL || 'https://app.clor.in');
  const host = hostForApp(id);
  if (host) return appAddress({ protocol: window.location.protocol, host, code });
  const appHost = hostForApp(id, frontDoor.hostname);
  if (appHost) return appAddress({ protocol: frontDoor.protocol, host: appHost, code });
  return appAddress({ protocol: frontDoor.protocol, host: frontDoor.host, code, search: id === 'admin' ? '' : `?app=${id}` });
}

export default function BooksAppDrawer({ company, code, explore }) {
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState(null);
  const { features } = useFeatures();
  const trigger = useRef(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const options = { skipWarehouseHeader: true, skipBranchHeader: true };
    Promise.all([apiFetch('/account/me', options), apiFetch('/billing/subscription', options)])
      .then(([me, billing]) => {
        if (live) setAccess((me.apps || []).filter(id => !billing.restricted || billing.ownedApps?.includes(id)));
      })
      .catch(() => { if (live) setAccess(false); });
    return () => { live = false; };
  }, [open, code, company]);

  const close = () => { setOpen(false); trigger.current?.focus(); };
  const enabled = id => features[id] && Array.isArray(access) && access.includes(id);
  return <>
    <button type="button" className="books-bar-button books-launcher" ref={trigger} onClick={() => { setAccess(null); setOpen(true); }}
      aria-label="Switch apps" title="Switch apps" aria-haspopup="dialog" aria-expanded={open}><Grid2X2 size={18} /></button>
    {open && <Drawer open onClose={close} title="Switch apps" description={company} widthClass="w-[min(24rem,100vw)]">
      <nav aria-label="Company apps" className="books-app-links">
        <button type="button" onClick={close} aria-current="page"><BooksLogo className="h-7 w-auto" /><span>Current app</span></button>
        {destinations.filter(({ id }) => id === 'admin' || (enabled(id) && (id !== 'attendance' || explore || !enabled('people')))).map(({ id, name, mark }) =>
          <a key={id} href={address(id, code)} target="_blank" rel="noopener" aria-label={`${name} (opens in a new tab)`}>
            <img src={mark} alt={name} className="h-7 w-auto" /><ArrowUpRight size={16} className="ml-auto" />
          </a>)}
      </nav>
      {access === null && <p className="ui-caption mt-3" role="status">Loading apps…</p>}
      {access === false && <p className="ui-caption mt-3" role="status">Couldn’t load your other apps. Open Admin Centre to check access.</p>}
    </Drawer>}
  </>;
}
