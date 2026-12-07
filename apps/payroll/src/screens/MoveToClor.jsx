import React, { useCallback, useEffect, useState } from 'react';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { Check } from '@ui/components/ui/lineIcons';
import { PageHeader, SkeletonCard } from '@ui/components/ui/Primitives';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { errorWords } from '@ui/utils/errorWords';

import { getPayrollSwitch, undoPayrollSwitchBatch } from '../api/payrollSwitch';

/**
 * Move your payroll to CLOR (plan U2). One path for the HR person or owner,
 * the client's CA through their payroll grant, and CLOR staff on a support
 * grant: people, salaries, the year so far, then a check against the last
 * payslip register. Each step that writes can be undone for 24 hours, until
 * the first payroll is approved. The steps' own forms are added step by step.
 */

const STEPS = {
  people: { title: 'People', words: 'Bring in everyone you pay, with their PAN, UAN and bank details.', noun: 'people' },
  salaries: { title: 'Salaries', words: 'Bring in each person’s salary from your last payslip register.', noun: 'salaries' },
  ytd: { title: 'Year-to-date', words: 'Bring in what each person was paid and taxed earlier this financial year.', noun: 'year-to-date' },
  check: { title: 'Check', words: 'Work out last month again in CLOR and compare it with your old payroll before the first real run.', noun: 'check' },
};

const STATUS_WORDS = { done: 'Done', undone: 'Undone', not_started: 'Not started' };

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const rows = (n) => `${n} ${n === 1 ? 'row' : 'rows'}`;

export default function MoveToClor() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await getPayrollSwitch());
      setError('');
    } catch (e) {
      setError(errorWords(e, 'open Move your payroll to CLOR'));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const undo = async (step, batch) => {
    const { noun } = STEPS[step.key];
    const ok = await confirmDialog({
      title: `Undo the ${noun} import?`,
      message: `What it added is removed and what it changed is put back. Rows someone changed since are left as they are. This can be done until ${when(batch.undoUntil)}.`,
      confirmLabel: 'Undo import',
    });
    if (!ok) return;
    setBusy(batch.id);
    try {
      const r = await undoPayrollSwitchBatch(batch.id);
      const left = r.skipped?.length || 0;
      notify.success(
        `Import undone: ${rows(r.restored)} put back, ${rows(r.removed)} removed.` +
          (left ? ` ${left === 1 ? '1 row was' : `${left} rows were`} changed by someone since and ${left === 1 ? 'was' : 'were'} left as it is.` : '')
      );
      load();
    } catch (e) {
      notify.error(errorWords(e, 'undo the import'));
    } finally {
      setBusy('');
    }
  };

  const title = 'Move your payroll to CLOR';
  if (error) {
    return (
      <div className="space-y-3">
        <PageHeader entity="settings" title={title} />
        <div className="px-5 lg:px-7 pb-8 max-w-3xl">
          <LoadFailed message={error} onRetry={load} />
        </div>
      </div>
    );
  }
  if (!data) return <SkeletonCard lines={4} />;

  const done = data.steps.filter((s) => s.status === 'done').length;
  return (
    <div className="space-y-3">
      <PageHeader entity="settings" title={title} description={`${done} of ${data.steps.length} done`} />
      <div className="px-5 lg:px-7 pb-8 max-w-3xl">
        <ol className="ui-list-surface overflow-hidden divide-y" style={{ borderColor: 'rgb(var(--border))' }}>
          {data.steps.map((step, i) => {
            const meta = STEPS[step.key] || { title: step.key, words: '', noun: step.key };
            const b = step.lastBatch;
            const isDone = step.status === 'done';
            return (
              <li key={step.key} className="flex items-start gap-3 px-4 py-3">
                <span
                  aria-hidden="true"
                  className={`mt-0.5 shrink-0 inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border text-xs font-semibold tabular-nums ${
                    isDone ? 'border-[rgb(var(--pos))] text-[rgb(var(--pos))]' : 'border-[rgb(var(--border-field))] text-[rgb(var(--fg-muted))]'
                  }`}
                >
                  {isDone ? <Check size={13} aria-hidden="true" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-medium">{meta.title}</h2>
                    {/* Done is what a step should be; only an undone step carries a tag. */}
                    {step.status === 'undone' ? <span className="ui-pill ui-pill-neutral">Undone</span> : <span className="sr-only">{STATUS_WORDS[step.status] || step.status}</span>}
                  </div>
                  <p className="ui-caption">{meta.words}</p>
                  {b ? (
                    <p className="ui-caption">
                      Last import {when(b.createdAt)}: {b.created} added, {b.updated} changed
                      {b.undoneAt ? `, undone ${when(b.undoneAt)}` : b.canUndo ? `. Can be undone until ${when(b.undoUntil)}.` : ''}
                    </p>
                  ) : null}
                </div>
                {b?.canUndo ? (
                  <button
                    type="button"
                    className="ui-btn ui-btn-secondary ui-btn-sm shrink-0"
                    aria-label={`Undo ${meta.noun} import`}
                    aria-busy={busy === b.id || undefined}
                    disabled={!!busy}
                    onClick={() => undo(step, b)}
                  >
                    Undo
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
