import React, { useEffect, useState } from 'react';
import { getFirmDirectory } from '@platform/admin/setups';
import { LoadError, Loading, PageHead } from './wsKit';
import './workspace.css';

export default function CaWorkspace({ allCompanies = [], switchCompany, openScreen }) {
  const [clients, setClients] = useState(null);
  const [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    let revision = 0;
    const load = () => {
      const request = ++revision;
      setClients(null);
      getFirmDirectory().then(data => {
        if (current && request === revision) setClients(Array.isArray(data?.clients) ? data.clients : false);
      }).catch(() => { if (current && request === revision) setClients(false); });
    };
    load();
    window.addEventListener('focus', load);
    return () => { current = false; window.removeEventListener('focus', load); };
  }, [attempt]);

  const names = new Map(allCompanies.filter(c => !c.supportGrant && !c.archivedAt).map(c => [c.id, c.name]));
  const rows = (clients || []).filter(c => names.has(c.orgId))
    .map(c => ({ ...c, name: names.get(c.orgId) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const query = search.trim().toLowerCase();
  const visible = rows.filter(c => [c.name, ...c.team].some(text => text.toLowerCase().includes(query)));

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead crumbs={['Companies', 'CA Firm Workspace']} scope="account"
          title="CA Firm Workspace" description="See which colleagues share access to your clients. Each client controls its own permissions."
          actions={<button type="button" className="ws-btn ws-btn--primary" onClick={() => openScreen('companySetups')}>Set up a client</button>}
        />
        {clients === null ? <Loading label="Checking client access…" /> : clients === false ? (
          <LoadError onRetry={() => setAttempt(n => n + 1)}>Couldn’t check client access. Try again.</LoadError>
        ) : <>
          <section className="grid gap-3" aria-label="Client companies">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="ws-h2">Your clients ({rows.length})</h2>
              {rows.length > 0 && <input type="search" className="ui-input w-full sm:max-w-xs" aria-label="Search clients or staff"
                placeholder="Search clients or staff" value={search} onChange={e => setSearch(e.target.value)} />}
            </div>
            {!rows.length ? <p className="ws-notice">No client companies are linked to your sign-in yet. Ask each client’s admin to add your verified email under Outside access → Accountants and choose your role.</p>
              : !visible.length ? <p role="status">No clients or staff match your search.</p>
              : <ul className="ws-list">
                {visible.map(client => <li key={client.orgId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1 break-words">
                    <h3 className="font-semibold">{client.name}</h3>
                    <p className="text-sm mt-1">{['You', ...client.team].join(', ')}</p>
                    {client.expiresAt && <p className="ui-caption mt-1">Your access ends {new Date(client.expiresAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })}</p>}
                  </div>
                  <button className="ws-btn ws-btn--quiet" type="button" onClick={() => switchCompany(client.orgId)} aria-label={'Open ' + client.name}>Open company</button>
                </li>)}
              </ul>}
          </section>
          <section aria-label="Firm staff" className="grid gap-2">
            <h2 className="ws-h2">Staff access</h2>
            <p className="text-sm">Invite staff to your firm in Members. Each client then adds the staff who need access and chooses their branch and role.</p>
            <div><button type="button" className="ws-row-link" onClick={() => openScreen('members')}>Manage firm members</button></div>
          </section>
        </>}
      </div>
    </div>
  );
}
