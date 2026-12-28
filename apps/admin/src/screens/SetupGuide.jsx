import { invitationCheck } from './setupInvitations';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight } from '@ui/components/ui/lineIcons';

import { getAccountMe, listInvitations, memberDirectory } from '@platform/admin/account';
import { getAccountOverview } from '@platform/admin/admin';
import { appChecks, appReader, appSteps, canStart, setupDetails } from './setupChecks';
import { setupFollowUp } from './setupFollowUp';
import { StepWork } from './SetupWork';
import { useSetupWork } from './useSetupWork';
import { WsDrawer } from './wsKit';
import './workspace.css';

/**
 * Setup guide at the foot of the Workspace rail (the "Setup" of Microsoft's
 * admin centre, Zoho One's "Getting started"): how far this company is from
 * being set up, and the next thing to do. Every step is read from data the
 * server already holds; nothing is ticked by hand. Shown to account owners
 * and admins only. A completed check may still have a problem or a reply.
 */

const isPrivileged = (m) => m.accountRole === 'OWNER' || m.accountRole === 'ADMIN' || (m.companies || []).some((c) => c.isAdmin);

/** The steps, each done or not, from what the server returned. Pure, for the tests. */
export function setupSteps({ tenantId, overview, profile, directory, invitations, pendingHere, pendingDeliveryHere, policy, profileRestricted, policyRestricted, subscriptions, checks }) {
  const company = (overview?.companies || []).find((c) => c.orgId === tenantId);
  const members = directory?.members || [];
  const here = members.map((m) => ({ ...m, place: (m.companies || []).find((c) => c.orgId === tenantId) })).filter((m) => m.place && m.status === 'ACTIVE');
  const privileged = members.filter((m) => m.status === 'ACTIVE' && isPrivileged(m));
  const check = invitationCheck(tenantId, { invitations, pendingHere, pendingDeliveryHere });
  const { pending } = check;
  // Membership can stay active when the person's sign-in has been switched
  // off. Keep them on the team and review the existing record before inviting.
  const disabled = here.filter(m => m.canSignIn === false);
  const branchIssues = here.filter(m => m.canSignIn !== false && m.place.branchIssue);
  const missingAccess = here.filter(m => m.canSignIn !== false && !m.place.branchIssue && !m.place.isAdmin && !m.place.apps?.length);
  const review = [...disabled, ...branchIssues, ...missingAccess];
  const accessHelp = [
    disabled.length && `Sign-in is off for ${disabled.length} ${disabled.length === 1 ? 'member' : 'members'}. Check their status in Members. Keep intentional restrictions in place.`,
    branchIssues.length && `${branchIssues.length} ${branchIssues.length === 1 ? 'member needs' : 'members need'} a branch access check. Check the existing member’s branches and roles before sending another invitation.`,
    missingAccess.length && `${missingAccess.length} active ${missingAccess.length === 1 ? 'person needs' : 'people need'} an app role in this company. Review their branch access in Members.`,
  ].filter(Boolean).join(' ');
  const details = [!profile?.pan && 'PAN', !profile?.addressLine && 'registered address'].filter(Boolean);
  return [
    {
      key: 'company',
      title: 'Add company details',
      state: profileRestricted ? 'restricted' : undefined,
      text: profileRestricted ? 'Ask a company administrator to check the PAN and registered address.' : details.length ? `Add the ${details.join(' and ')} in Company profile.` : 'Check the details in Company profile.',
      result: company?.gstin ? 'Done' : 'Profile complete. If registered for GST, check the GSTIN in Books.',
      screen: 'company',
      done: !profileRestricted && Boolean(company && !details.length),
    },
    check.params ? {
      key: 'invite', title: 'Check invitation emails', text: check.title + '. ' + check.text,
      screen: 'invitations', params: check.params, done: false,
    } : {
      key: 'invite',
      title: 'Invite your team',
      text: 'Bring in the people who will work here.',
      screen: 'members',
      params: { add: 'people' },
      done: here.length > 1 || Boolean(check.sent),
      result: check.sent ? 'Sent to the email service. Check Invitations for acceptance.' : 'Team members have joined this company.',
    },
    {
      key: 'access',
      title: 'Check app access for active members',
      result: pending ? 'Active members have an app role and a branch. Check new members again after they accept.' : 'Active members have an app role and a branch.',
      text: accessHelp || 'Check company membership and assign a role that opens an app.',
      screen: 'members',
      params: review.length === 1 && review[0].userId ? { member: review[0].userId }
        : { companyId: tenantId, ...(branchIssues.length && branchIssues.length === review.length ? { risk: 'branch' } : {}) },
      done: here.length > 0 && review.length === 0,
    },
    ...appSteps(subscriptions, checks),
    {
      key: 'secure',
      title: 'Protect admin sign-in',
      state: policyRestricted ? 'restricted' : undefined,
      text: policyRestricted ? 'Ask a company administrator to check sign-in protection.' : 'Require a second sign-in step for owners and administrators across this account.',
      screen: 'security',
      done: !policyRestricted && (Boolean(policy?.requireAdminTwoFactor) || (privileged.length > 0 && privileged.every((m) => m.authenticator))),
    },
  ];
}

export default function SetupGuide({ tenant, goTo, screen, navItems, openApp }) {
  // Home already renders the same checklist. Avoid a second set of reads on every visit.
  if (screen === 'home') return null;
  return <CompanyGuide key={JSON.stringify([tenant?.id, tenant?.branchId, tenant?.subscriptions, screen])} tenant={tenant} goTo={goTo} navItems={navItems} openApp={openApp} />;
}

function CompanyGuide({ tenant, goTo, navItems, openApp }) {
  const [steps, setSteps] = useState(null);
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const orgId = tenant?.id;
  const subsKey = (tenant?.subscriptions || []).join(',');

  useEffect(() => {
    if (!orgId) return undefined;
    let live = true;
    (async () => {
      const me = await getAccountMe();
      if (!live) return;
      if (!['OWNER', 'ADMIN'].includes(me?.role)) {
        setSteps(null);
        setOpen(false);
        return;
      }
      const [overview, details, directory, summary, checks] = await Promise.all([
        getAccountOverview(),
        setupDetails(orgId),
        memberDirectory(),
        listInvitations({ view: 'summary' }),
        appChecks(subsKey.split(','), me.apps, appReader(orgId)),
      ]);
      if (live) setSteps(setupSteps({ tenantId: orgId, overview, ...details, directory, invitations: summary.invitations, pendingHere: summary.pendingHere, pendingDeliveryHere: summary.pendingDeliveryHere, subscriptions: subsKey.split(','), checks }));
    })().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [orgId, subsKey, attempt]);

  // Only check assignments in the closed rail when progress alone would
  // hide it. Reuse that read in the drawer and refresh on opening.
  const done = steps?.filter(s => s.done).length;
  const complete = Boolean(steps && done === steps.length);
  const work = useSetupWork(complete || open ? orgId : null);
  if (failed) return <button type="button" className="ui-split-mod ws-setup-ring" title="Setup progress unavailable. Try again."
    onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Retry setup check</button>;
  if (!steps) return null;
  const canOpen = key => !navItems || navItems.some(item => item.key === key);
  const count = complete ? setupFollowUp(steps, work.data, canOpen, openApp).follow.length : 0;
  // Keep the trigger mounted until navigation so closing the last item
  // still returns keyboard focus to the shortcut.
  if (complete && !visited && !work.error && !count) return null;
  const label = count ? 'Follow-up' : complete && work.error ? 'Check setup' : 'Setup';
  function review() {
    setVisited(true);
    setOpen(true);
    if (complete) work.reload();
  }
  const pct = done / steps.length;
  const C = 2 * Math.PI * 15;

  return (
    <>
      <button type="button" className="ui-split-mod ws-setup-ring" aria-haspopup="dialog" onClick={review}
        title={count ? 'Review setup problems and replies' : complete && work.error ? 'Retry setup follow-up' : 'Set up your workspace'}>
        <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="15" className="ws-setup-ring-track" />
          <circle cx="18" cy="18" r="15" className="ws-setup-ring-fill" strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 18 18)" />
          <text x="18" y="22" textAnchor="middle" className="ws-setup-ring-text">{count || (complete && work.error ? '?' : done + '/' + steps.length)}</text>
        </svg>
        {/* Named by its visible word, then the count for a screen reader (axe label-content-name-mismatch). */}
        <span>{label}</span><span className="sr-only">{count ? ' · ' + count + ' to review · Setup' : ''}: {done} of {steps.length} done</span>
      </button>

      <SetupChecklist orgId={orgId} steps={steps} openApp={openApp} retry={() => setAttempt(n => n + 1)}
        open={open} onClose={() => setOpen(false)} goTo={goTo} companyName={tenant.name} canOpen={canOpen}
        assignments={work} initialView={complete ? 'follow' : 'all'} />
    </>
  );
}

export function SetupChecklist(props) {
  return props.open ? <OpenChecklist key={props.orgId} {...props} /> : null;
}

function OpenChecklist({ orgId, steps, open, onClose, goTo, openApp, retry, companyName, canOpen = () => true, assignments, initialView = 'all' }) {
  const local = useSetupWork(assignments ? null : orgId);
  const work = assignments || local;
  const [view, setView] = useState(initialView);
  const done = steps.filter(step => step.done).length;
  const pct = done / steps.length;
  const { next, follow, mine } = setupFollowUp(steps, work.data, canOpen, openApp);
  const filters = { all: ['All steps', steps], mine: ['My open steps', mine], follow: ['Follow-up', follow] };
  const shown = view === 'all' ? steps : filters[view][1];
  const feedback = useRef(null);
  const removed = work.notice && !shown.some(step => step.key === work.notice.step);
  // Clearing a problem can remove the focused row. Move focus before the
  // drawer sees the removal and restores focus to its outer container.
  useLayoutEffect(() => {
    feedback.current?.focus();
  }, [work.notice]);
  return (
    <WsDrawer open={open} onClose={onClose} title="Set up your workspace" description={`${companyName ? companyName + ' · ' : ''}${done} of ${steps.length} done`}>
      <div className="ws-meter-bar" role="meter" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Setup progress">
        <span style={{ width: `${Math.round(pct * 100)}%` }} />
      </div>
      {work.loading && <p role="status">Checking who is responsible…</p>}
      {work.data?.readOnly && <p>{work.data.readOnly}</p>}
      {work.error && <div role="alert" className="ws-step-work">{work.error}
        <button type="button" className="ws-btn ws-btn--quiet" onClick={work.reload}>Reload assignments</button>
        {view !== 'all' && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setView('all')}>Show all steps</button>}
      </div>}
      {work.data && <>
        <div role="group" aria-label="Filter setup steps" className="ws-setup-filters">
          {Object.entries(filters).map(([key, [label, rows]]) => (
            <button type="button" key={key} className="ws-btn ws-btn--small" aria-pressed={view === key}
              disabled={work.busy} onClick={() => setView(key)}>
              {view === key && <Check size={14} aria-hidden="true" />}{label} ({rows.length})
            </button>
          ))}
        </div>
        {follow.length > 0 && <p className="ws-item-sub">Follow-up includes saved problems, replies from CLOR and steps that need a new owner. Progress above counts completed checks.</p>}
        {!shown.length && <p role="status">{view === 'mine' ? 'No open steps assigned to you.' : 'No setup steps need follow-up.'} Choose All steps to see the full checklist.</p>}
      </>}
      {removed && <p ref={feedback} tabIndex={-1} role="status">{work.notice.text}</p>}
      <ol className="ws-setup-steps">
        {shown.map((s) => (
          <li key={s.key} data-done={s.done || undefined} className="ws-guided-step">
            <div className="ws-step-heading">
              <span className="ws-setup-step-mark" aria-hidden="true">{s.done ? <Check size={14} /> : null}</span>
              <span className="ws-item-text">
                <span className="ws-item-title">{s.title}</span>
                <span className="ws-item-sub">{s.done ? s.result || 'Done' : s.state === 'restricted' || s.app || canOpen(s.screen) ? s.text : 'Ask an administrator with access to complete this step.'}</span>
              </span>
              {s.state === 'failed' && retry ? (
                <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" aria-label={`Retry ${s.name} check`} onClick={retry}>Retry</button>
              ) : s.done || !canStart(s, canOpen, openApp) ? null : (
                <button
                  type="button"
                  className="ws-btn ws-btn--quiet ws-btn--small ws-btn--trail"
                  aria-label={`${next === s && !work.loading ? 'Continue' : 'Open'} · ${s.title}`}
                  onClick={() => {
                    onClose();
                    if (s.app) openApp(s.app, s.screen);
                    else goTo?.(s.screen, s.params);
                  }}
                >
                  {next === s && !work.loading ? 'Continue' : 'Open'} <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
            <StepWork work={work} feedback={feedback} step={s.key} done={s.done} openTicket={canOpen('support') && goTo
              ? ticket => { onClose(); goTo('support', { ticket }); } : null} />
          </li>
        ))}
      </ol>
    </WsDrawer>
  );
}
