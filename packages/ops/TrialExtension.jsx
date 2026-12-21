import React, { useId, useState } from 'react';
import { notify } from '@ui/components/ui/notify';
import { dayTimeText } from '@ui/utils/errorWords';
import Modal from '@ui/components/ui/Modal';
import { ReasonDrawer } from './kit';
import { opsExtendTrial } from './api';

const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function TrialExtension({ account, onClose, onDone }) {
  // A background reload must never change what the operator is confirming.
  const [review] = useState(account);
  const [openedAt] = useState(Date.now);
  const [days, setDays] = useState('14');
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState('');
  const input = useId();
  const { trialEndsAt: reviewedEnd, trialVersion } = review;
  const current = reviewedEnd === null ? 0 : Date.parse(reviewedEnd);
  const available = timestamp(trialVersion) && (reviewedEnd === null || timestamp(reviewedEnd));
  const valid = /^\d{1,2}$/.test(days) && Number(days) >= 1 && Number(days) <= 90;
  const projected = Math.max(current, openedAt) + Number(days) * 86_400_000;

  const confirm = async reason => {
    setSaving(true);
    try {
      const result = await opsExtendTrial(review.id, Number(days), reason, { reviewedEnd, trialVersion });
      if (!timestamp(result?.trialEndsAt)) throw new Error();
      notify.success('Trial now ends ' + dayTimeText(result.trialEndsAt) + ' IST.');
    } catch (err) {
      setSaving(false);
      if (err?.status === 409 || !err?.status || err.status >= 500) {
        if (err?.code === 'FOLLOW_UP_CONFLICT' || err?.data?.code === 'FOLLOW_UP_CONFLICT') {
          setBlocked('Another follow-up uses this date. The trial is unchanged. Ask Billing to check both records.');
        } else if (err?.status === 409) {
          setBlocked('This trial changed. Check the latest end date before adding days.');
        } else {
          setBlocked('We could not confirm the change. Check the latest end date before trying again.');
        }
      }
      throw err;
    }
    onDone();
  };

  if (!available || blocked) {
    return (
      <Modal title="Check the trial" onClose={onClose} maxWidthClass="max-w-[420px]"
        footer={<button type="button" className="ws-btn ws-btn--primary ops-trial-reload" onClick={onDone}>
          {blocked ? 'Review latest trial' : 'Refresh trial details'}
        </button>}>
        <p className="font-semibold">{review.title || review.name}</p>
        <p className="mt-2" role="alert">{blocked || 'The trial details are incomplete. Refresh before adding days.'}</p>
        {blocked && valid && <p className="mt-2">You requested {days} extra {Number(days) === 1 ? 'day' : 'days'}. The estimated end was {dayTimeText(projected)} IST.</p>}
      </Modal>
    );
  }

  return (
    <ReasonDrawer open title="Extend the trial" confirmLabel="Extend trial"
      what={<>Add free days for <strong>{review.title || review.name}</strong>. There is no charge. Existing follow-ups and reminder choices stay in place.</>}
      dirty={days !== '14'} ready={valid && !saving} onClose={onClose} onConfirm={confirm}>
      <fieldset className="ops-trial-review grid gap-2" disabled={saving}>
        <legend className="text-sm font-semibold">{!current ? 'No end date set' : (current <= openedAt ? 'Ended ' : 'Current end · ') + dayTimeText(current) + ' IST'}</legend>
        <label htmlFor={input} className="text-sm font-semibold">Extra days</label>
        <input id={input} className="ui-input tabular-nums" inputMode="numeric" aria-describedby={input + '-hint'}
          value={days} onChange={e => setDays(e.target.value)} aria-invalid={!valid} style={{ maxWidth: 140 }} />
        <span id={input + '-hint'} className="ws-card-blurb" role={valid ? undefined : 'alert'}>Enter 1 to 90 whole days.</span>
        <span className="ui-quick-days" role="group" aria-label="Quick picks">
          {[7, 14, 30].map(n => <button key={n} type="button" className="ui-quick-day" aria-pressed={valid && Number(days) === n}
            onClick={() => setDays(String(n))}>+{n} days</button>)}
        </span>
        <p aria-live="polite">{valid && <strong>Estimated end · {dayTimeText(projected)} IST</strong>}</p>
        <p className="ws-card-blurb">Days start at the current end or when you confirm, whichever comes later. The customer can see your reason in their security log. Leave out private staff notes.</p>
      </fieldset>
    </ReasonDrawer>
  );
}
