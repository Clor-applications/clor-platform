import React, { useEffect, useState } from 'react';
import Modal from '@ui/components/ui/Modal';
import { Button } from '@ui/components/ui/Primitives';
import { errorWords } from '@ui/utils/errorWords';
import { getUserAccess } from '@platform/admin/admin';
import { addOutsideAccess, changeOutsideAccess, endOutsideAccess, pauseOutsideAccess, resumeOutsideAccess } from '@platform/admin/outsideAccess';
import { APP_LABEL, actionLabel, appsText, endOfDay, indiaDay, indiaTime } from './outsideAccessModel';

const consequence = {
  add: 'They keep their own sign-in. Next, choose a role in Members and tell them which company to open. No email will be sent.',
  renew: 'Their previous roles will work again in the selected apps. Check each role before granting access.',
  pause: 'Their next request here will be blocked. You can resume before the end date.',
  resume: 'Their existing roles will work again in the apps shown above.',
  end: 'Their next request here will be blocked. The history and roles stay on file. Returning requires a fresh grant.',
};

export default function OutsideAccessForm({ action, row, tenant, branch, apps, onDone, onClose, refresh }) {
  const fresh = action === 'add' || action === 'renew';
  const editing = fresh || action === 'change';
  const [email, setEmail] = useState(row?.person.email || '');
  const [chosen, setChosen] = useState(fresh ? [] : row.apps || apps);
  const expired = Boolean(row?.expiresAt && Date.parse(row.expiresAt) <= Date.now());
  const [until, setUntil] = useState(fresh || expired ? '' : indiaDay(row.expiresAt));
  const [reason, setReason] = useState('');
  const [review, setReview] = useState(false);
  const [roles, setRoles] = useState(row?.member === false ? { version: 'removed', roles: [] } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(false);
  const name = row?.person.name || email;
  const org = tenant?.id;
  const reviewedAt = row?.updatedAt;
  const moved = fresh || expired || until !== indiaDay(row.expiresAt);
  const changed = fresh || chosen.length !== (row.apps || apps).length || chosen.some(a => !(row.apps || apps).includes(a));
  const ends = moved ? endOfDay(until) : row.expiresAt;
  const maySave = !editing || (chosen.length > 0 && (changed || moved) && (!(fresh || expired) || Boolean(until)) && (!ends || Date.parse(ends) > Date.now()));
  const toggle = a => setChosen(c => c.includes(a) ? c.filter(x => x !== a) : [...c, a]);
  const effect = row?.status === 'SUSPENDED' ? 'Access stays paused until you resume it.'
    : expired ? 'A new date will restore access immediately.' : 'Changes apply on their next request.';

  useEffect(() => {
    if (action !== 'renew' || row.member === false) return;
    let live = true;
    getUserAccess(org, row.person.id).then(result => {
      if (!live) return;
      if (!result.version || result.branchIds?.length !== 1 || result.branchIds[0] !== branch.id || result.warehouseIds?.length || result.warehouseRoles?.length) {
        setError('Check the original branch and warehouse permissions in Members with your company administrator first.');
        return;
      }
      setRoles(result);
    }).catch(e => { if (live) { setError(errorWords(e, 'check previous roles')); setReload(true); } });
    return () => { live = false; };
  }, [action, org, row, branch]);

  const submit = async e => {
    e.preventDefault();
    if (busy || reload || !maySave || (action === 'renew' && !roles)) return;
    setError('');
    if (editing && !review) return setReview(true);
    setBusy(true);
    try {
      if (fresh) {
        const previous = roles ? { id: row.id, reviewedAt, version: roles.version } : undefined;
        const saved = await addOutsideAccess(org, { email: email.trim(), branchId: branch.id, apps: chosen, expiresAt: ends, previous });
        if (!saved?.id || (previous && saved.id !== previous.id)) throw new Error();
        onDone('Access recorded. Check their role in Members.', saved.id);
      } else if (action === 'change') {
        const saved = await changeOutsideAccess(row.id, { reviewedAt, ...(changed && { apps: chosen }), ...(moved && { expiresAt: ends }) });
        if (saved?.ok !== true) throw new Error();
        onDone(row.status === 'SUSPENDED' ? 'Changes saved. Access is still paused.' : 'Access updated.');
      } else {
        const saved = action === 'pause' ? await pauseOutsideAccess(row.id, reason.trim() || null, reviewedAt)
          : action === 'end' ? await endOutsideAccess(row.id, reason.trim() || null, reviewedAt)
            : await resumeOutsideAccess(row.id, reviewedAt);
        if (saved?.ok !== true) throw new Error();
        onDone({ pause: 'Access paused.', end: 'Access ended.', resume: 'Access resumed.' }[action]);
      }
    } catch (err) {
      const uncertain = !err.status || err.status === 408 || err.status >= 500;
      setReload(uncertain || (err.status === 409 && err.code !== 'OUTSIDE_EMAIL') || err.status === 404);
      setError(uncertain ? 'We could not confirm the result. Refresh and check the entry before trying again.' : errorWords(err, 'save access'));
    } finally {
      setBusy(false);
    }
  };
  const title = action === 'add' ? 'Add accountant' : action === 'renew' ? 'Grant access again' : actionLabel[action] + ' access';
  return <Modal title={review ? 'Review access' : title} busy={busy} onClose={onClose} maxWidthClass="max-w-lg">
    <form onSubmit={submit} className="ws ws-outside-form space-y-3 text-sm">
      <p><strong>{tenant?.name || 'This company'}</strong>{fresh && ' · ' + branch.branchName}</p>
      {row && <p><strong>{name}</strong>{name !== email && ' · ' + email}<br />{appsText(row.apps)} · {indiaTime(row.expiresAt)}</p>}
      {!fresh && row.branches?.length > 0 && <p>Branches · {row.branches.join(', ')}</p>}
      {action === 'renew' && <p role="status">{roles ? 'Previous roles — ' + (roles.roles.map(r => r.name + ' (' + r.scope + ')').join(', ') || 'None') : !error && 'Checking previous roles…'}</p>}
      {editing && !review ? <>
        {action === 'add' && <label className="block"><span className="ui-label">Accountant’s verified CLOR email</span>
          <input type="email" autoComplete="off" className="ui-input w-full" required value={email} onChange={e => setEmail(e.target.value)} />
          <span className="ui-caption block">Confirm the address directly with their firm. They need a CLOR sign-in of their own.</span>
        </label>}
        <fieldset>
          <legend className="ui-label">Allowed apps</legend>
          {apps.map(a => <label key={a} className="flex items-center gap-2 py-1">
            <input type="checkbox" className="ui-checkbox" checked={chosen.includes(a)} onChange={() => toggle(a)} /> {APP_LABEL[a] || a}
          </label>)}
          <p className="ui-caption">Choose at least one. Their role and your plan decide what they can use.</p>
        </fieldset>
        <label className="block"><span className="ui-label">End date in India</span>
          <input type="date" required={Boolean(fresh || expired)} className="ui-input" min={indiaDay(Date.now())} value={until} onChange={e => setUntil(e.target.value)} />
          <span className="ui-caption block">A new date includes the whole day in India. {fresh || expired ? 'Choose an end date.' : 'Clearing this removes the time limit.'}</span>
        </label>
      </> : <>
        {review && <div role="status" className="ws-access-review">
          <strong>{fresh ? 'Grant to ' + email.trim() : 'After this change'}</strong>
          <p>{appsText(changed ? chosen : row.apps)} · {indiaTime(ends)}</p>
        </div>}
        <p>{action === 'renew' && !roles.roles.length ? consequence.add : consequence[action] || effect}</p>
        {(action === 'pause' || action === 'end') && <label className="block"><span className="ui-label">Reason (optional)</span>
          <input className="ui-input w-full" maxLength={150} value={reason} onChange={e => setReason(e.target.value)} placeholder="Kept in the history" /></label>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {reload ? <button type="button" className="ws-btn ws-btn--primary" onClick={() => refresh({
          action, id: row?.id, email: email.trim().toLowerCase(), apps: editing ? chosen : null, ends: editing ? ends : null,
        })}>Refresh access</button>
          : <Button plain className={'ws-btn ' + (action === 'end' ? 'ws-btn--danger' : 'ws-btn--primary')} loading={busy}
            disabled={!maySave || (action === 'renew' && !roles)} type="submit">{editing && !review ? 'Review access' : actionLabel[action]}</Button>}
        {review && !reload && <button type="button" disabled={busy} className="ws-btn ws-btn--quiet" onClick={() => { setReview(false); setError(''); }}>Back</button>}
        <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}
