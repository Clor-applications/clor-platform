import React, { useEffect, useState } from 'react';
import { Check, ChevronRight } from '@ui/components/ui/lineIcons';

import { apiFetch } from '@platform/http';
import { getAccountMe, listInvitations, memberDirectory } from '@platform/admin/account';
import { getAccountOverview } from '@platform/admin/admin';
import { getPolicy } from '@platform/admin/security';
import { canStart, peopleCheck } from './setupChecks';
import { StepWork } from './SetupWork';
import { useSetupWork } from './useSetupWork';
import { WsDrawer } from './wsKit';
import './workspace.css';

/**
 * Setup guide at the foot of the Workspace rail (the "Setup" of Microsoft's
 * admin centre, Zoho One's "Getting started"): how far this company is from
 * being set up, and the next thing to do. Every step is read from data the
 * server already holds; nothing is ticked by hand. Shown to account owners
 * and admins only, and gone once every step is done.
 */

const isPrivileged = (m) => m.accountRole === 'OWNER' || m.accountRole === 'ADMIN' || (m.companies || []).some((c) => c.isAdmin);

/** The steps, each done or not, from what the server returned. Pure, for the tests. */
export function setupSteps({ tenantId, overview, profile, directory, invitations, policy, people }) {
  const company = (overview?.companies || []).find((c) => c.orgId === tenantId);
  const members = directory?.members || [];
  const here = members.map((m) => ({ ...m, place: (m.companies || []).find((c) => c.orgId === tenantId) })).filter((m) => m.place && m.status === 'ACTIVE');
  const privileged = members.filter((m) => m.status === 'ACTIVE' && isPrivileged(m));
  const pending = (invitations || []).some(i => i.status === 'PENDING'
    && (i.grants || i.companies || []).some(grant => grant.orgId === tenantId));
  const missingAccess = here.filter(m => !m.place.isAdmin && !m.place.apps?.length);
  const details = [!profile?.pan && 'PAN', !profile?.addressLine && 'registered address'].filter(Boolean);
  return [
    {
      key: 'company',
      title: 'Add company details',
      text: details.length ? `Add the ${details.join(' and ')} in Company profile.` : 'Check the details in Company profile.',
      result: company?.gstin ? 'Done' : 'Profile complete. If registered for GST, check the GSTIN in Books.',
      screen: 'company',
      done: Boolean(company && !details.length),
    },
    {
      key: 'invite',
      title: 'Invite your team',
      text: 'Bring in the people who will work here.',
      screen: 'members',
      params: { add: 'people' },
      done: here.length > 1 || pending,
      result: pending && here.length <= 1 ? 'Invitation sent. Check Invitations for acceptance.' : 'Team members have joined this company.',
    },
    {
      key: 'access',
      title: 'Check app access for active members',
      result: pending ? 'Active members have access. Check new members again after they accept.' : 'Active members have access.',
      text: missingAccess.length
        ? `${missingAccess.length} active ${missingAccess.length === 1 ? 'person needs' : 'people need'} an app role in this company. Review their branch access in Members.`
        : 'Check company membership and assign a role that opens an app.',
      screen: 'members',
      done: here.length > 0 && missingAccess.length === 0,
    },
    ...(people ? [{
      key: 'people',
      title: 'Check employees in People',
      text: people.state === 'loading' ? 'Checking the employee directory…'
        : people.state === 'failed' ? 'Could not check People. Retry before adding employees.'
          : people.state === 'restricted' ? 'Ask someone with access to Employees in People to check the directory.'
            : 'No current employees are visible to you. Ask HR to check the list before adding or importing employees. A staff invitation only gives sign-in access.',
      result: `People shows ${people.count} current ${people.count === 1 ? 'employee' : 'employees'} in your view.`,
      app: 'people',
      screen: 'employees',
      state: people.state,
      done: people.state === 'ready' && people.count > 0,
    }] : []),
    {
      key: 'secure',
      title: 'Protect admin sign-in',
      text: 'Require a second sign-in step for owners and administrators across this account.',
      screen: 'security',
      done: Boolean(policy?.requireAdminTwoFactor) || (privileged.length > 0 && privileged.every((m) => m.authenticator)),
    },
  ];
}

export default function SetupGuide({ tenant, goTo, screen, navItems, openApp }) {
  return <CompanyGuide key={`${tenant?.id}:${tenant?.branchId}:${screen}`} tenant={tenant} goTo={goTo} navItems={navItems} openApp={openApp} />;
}

function CompanyGuide({ tenant, goTo, navItems, openApp }) {
  const [steps, setSteps] = useState(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const orgId = tenant?.id;
  const hasPeople = tenant?.subscriptions?.includes('people');

  useEffect(() => {
    if (!orgId) return undefined;
    let live = true;
    (async () => {
      const me = await getAccountMe();
      if (!live || !['OWNER', 'ADMIN'].includes(me?.role)) return;
      const [overview, profile, directory, invitations, policy, people] = await Promise.all([
        getAccountOverview(),
        apiFetch(`/orgs/${encodeURIComponent(orgId)}/company-profile`, { skipWarehouseHeader: true }).then(r => r.company),
        memberDirectory(),
        listInvitations().then(r => r.invitations),
        getPolicy().then(r => r.policy),
        !hasPeople ? null : !me.apps?.includes('people') ? { state: 'restricted' }
          : apiFetch(`/orgs/${encodeURIComponent(orgId)}/people/overview`, { skipWarehouseHeader: true })
            .then(result => peopleCheck(result), error => peopleCheck(null, error)),
      ]);
      if (live) setSteps(setupSteps({ tenantId: orgId, overview, profile, directory, invitations, policy, people }));
    })().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [orgId, hasPeople, attempt]);

  if (failed) return <button type="button" className="ui-split-mod ws-setup-ring" title="Setup progress unavailable. Try again."
    onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Retry setup check</button>;
  if (!steps) return null;
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const pct = done / steps.length;
  const C = 2 * Math.PI * 15;

  return (
    <>
      <button type="button" className="ui-split-mod ws-setup-ring" onClick={() => setOpen(true)} title="Set up your workspace">
        <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="15" className="ws-setup-ring-track" />
          <circle cx="18" cy="18" r="15" className="ws-setup-ring-fill" strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 18 18)" />
          <text x="18" y="22" textAnchor="middle" className="ws-setup-ring-text">{done}/{steps.length}</text>
        </svg>
        {/* Named by its visible word, then the count for a screen reader (axe label-content-name-mismatch). */}
        <span>Setup</span><span className="sr-only">: {done} of {steps.length} done</span>
      </button>

      <SetupChecklist orgId={orgId} steps={steps} openApp={openApp} retry={() => setAttempt(n => n + 1)} open={open} onClose={() => setOpen(false)} goTo={goTo} companyName={tenant.name} canOpen={key => !navItems || navItems.some(item => item.key === key)} />
    </>
  );
}

export function SetupChecklist(props) {
  return props.open ? <OpenChecklist key={props.orgId} {...props} /> : null;
}

function OpenChecklist({ orgId, steps, open, onClose, goTo, openApp, retry, companyName, canOpen = () => true }) {
  const work = useSetupWork(orgId);
  const done = steps.filter(step => step.done).length;
  const pct = done / steps.length;
  const next = steps.find(step => !step.done && canStart(step, canOpen, openApp));
  return (
    <WsDrawer open={open} onClose={onClose} title="Set up your workspace" description={`${companyName ? companyName + ' · ' : ''}${done} of ${steps.length} done`}>
      <div className="ws-meter-bar" role="meter" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Setup progress">
        <span style={{ width: `${Math.round(pct * 100)}%` }} />
      </div>
      {work.loading && <p role="status">Checking who is responsible…</p>}
      {work.data?.readOnly && <p>{work.data.readOnly}</p>}
      {work.error && <div role="alert" className="ws-step-work">{work.error}
        <button type="button" className="ws-btn ws-btn--quiet" onClick={work.reload}>Reload assignments</button>
      </div>}
      <ol className="ws-setup-steps">
        {steps.map((s) => (
          <li key={s.key} data-done={s.done || undefined} className="ws-guided-step">
            <div className="ws-step-heading">
              <span className="ws-setup-step-mark" aria-hidden="true">{s.done ? <Check size={14} /> : null}</span>
              <span className="ws-item-text">
                <span className="ws-item-title">{s.title}</span>
                <span className="ws-item-sub">{s.done ? s.result || 'Done' : s.app || canOpen(s.screen) ? s.text : 'Ask an administrator with access to complete this step.'}</span>
              </span>
              {s.state === 'failed' && retry ? (
                <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" aria-label="Retry People check" onClick={retry}>Retry</button>
              ) : s.done || !canStart(s, canOpen, openApp) ? null : (
                <button
                  type="button"
                  className="ws-btn ws-btn--quiet ws-btn--small ws-btn--trail"
                  aria-label={`${next === s ? 'Continue' : 'Open'} · ${s.title}`}
                  onClick={() => {
                    onClose();
                    if (s.app) openApp(s.app, s.screen);
                    else goTo?.(s.screen, s.params);
                  }}
                >
                  {next === s ? 'Continue' : 'Open'} <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
            <StepWork work={work} step={s.key} openTicket={canOpen('support') && goTo
              ? ticket => { onClose(); goTo('support', { ticket }); } : null} />
          </li>
        ))}
      </ol>
    </WsDrawer>
  );
}
