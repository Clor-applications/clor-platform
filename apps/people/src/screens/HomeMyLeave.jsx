import React from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { CalendarPlus } from '@ui/components/ui/lineIcons';

import { isHourly } from '@ui/timeOff/partOfDay';
import { balanceWords } from '../time/leaveBalanceWords';
import { useCanActForSelf } from '@ui/timeOff/shared';
import { getMyLeave } from '../../../attendance/src/api/attendance';

/*
 * People → Home, the reader's own leave (24 Nov 2026, from the reference products in
 * DESIGN.md: a home page shows your own days left and lets you ask for leave from it).
 * Shown only to someone with an employee file and at least one leave type; it sits beside
 * the check-in, and Home's one primary stays Add an employee.
 */

export default function HomeMyLeave({ openScreen }) {
  const { data: me, error, reload } = useRequest(getMyLeave, []);
  const canAct = useCanActForSelf();
  if (error && ![401, 403, 404].includes(error.status)) {
    return (
      <section className="flex items-center" aria-label="Your leave">
        <p className="ui-caption" role="status">Couldn’t load your leave balance.</p>
        <button type="button" className="ui-btn ui-btn-secondary" onClick={reload}>Retry</button>
      </section>
    );
  }
  if (!me?.types?.length) return null;
  const left = balanceWords(me.types);
  const waiting = (me.requests || []).filter((r) => r.status === 'PENDING').length;
  const ask = canAct;
  const hasHours = me.types.some((type) => type.isPaid && type.available != null && isHourly(type));
  const fallback = me.types.some((type) => type.isPaid) ? 'See leave details' : 'Unpaid leave only';
  return (
    <section className="ui-card p-4 flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap" aria-labelledby="home-my-leave-h">
      <div className="min-w-0 sm:flex-1">
        <h2 id="home-my-leave-h" className="ui-t-sec">Your leave</h2>
        <p className="ui-caption tabular-nums">
          {left ? `${hasHours ? 'Available' : 'Days left'}: ${left}` : fallback}
          {waiting ? ` · ${waiting} ${waiting === 1 ? 'request waits' : 'requests wait'} for approval` : ''}
        </p>
      </div>
      <button type="button" className="ui-btn ui-btn-secondary shrink-0" onClick={() => openScreen?.('myLeave', ask ? { ask: '1' } : undefined)}>
        <CalendarPlus size={16} aria-hidden="true" /> {ask ? 'Ask for leave' : 'My leave'}
      </button>
    </section>
  );
}
