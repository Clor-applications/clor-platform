import React from 'react';
import { accessApps, appList } from './quoteApps';

export function ClientRequest({ request }) {
  const { apps = [], users, companySize } = request || {};
  if (!apps.length && !users && !companySize) return null;
  return <span>
    <b>Client request</b>{apps.length > 0 && <> · {appList(apps)}</>}
    {Boolean(users) && <> · {users} {Number(users) === 1 ? 'sign-in' : 'sign-ins'}</>}
    {companySize && <> · {companySize.replace('-', '–')} employees</>}
  </span>;
}

export function QuoteCoverage({ request, plan, quantity }) {
  const requested = request?.apps || [];
  const included = accessApps(plan?.apps);
  const missing = plan ? requested.filter(app => !included.includes(app)) : [];
  const users = request?.users;
  const changed = plan?.unit === 'USER' && users && Number(quantity) > 0 && Number(quantity) !== Number(users);
  if (!requested.length && !users && !request?.companySize) return null;
  return <div className="grid gap-2" role="status">
    <p className="ws-card-blurb"><ClientRequest request={request} /></p>
    {missing.length > 0 && <p className="ws-notice">Missing from this plan: <b>{appList(missing)}</b>. Check with the client which apps to include before you proceed.</p>}
    {Boolean(changed) && <p className="ws-notice">The client asked for {users} {Number(users) === 1 ? 'sign-in' : 'sign-ins'}. Confirm the new quantity with them.</p>}
  </div>;
}
