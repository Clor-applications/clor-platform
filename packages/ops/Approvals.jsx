import { useQueue, useQueueView } from './useQueue';
import React, { useCallback, useState } from 'react';
import { confirmDialog, notify } from '@ui/components/ui/notify';

import { PageHead } from '../../apps/admin/src/screens/wsKit';
import { Empty, Err, Loading, Pager, ReasonDrawer, Tabs, countsChanged, useRowBusy, when, errorWords } from './kit';
import { opsApprovalLimit, opsApprovalStep, opsApprovals } from './api';
import { Button } from '@ui/components/ui/Primitives';

/**
 * Approvals (operator console, Trust; server: routes/opsApprovals.ts). A deal
 * whose discount is over the limit, or apps given free or cheaper by hand
 * (a grant, services/ops/grants.ts), waits here until someone other than the
 * person who asked approves it, with their authenticator code. Only then is
 * it applied. The owner sets the limit.
 */
const PILL = { PENDING: 'ws-pill ws-pill--warn', APPROVED: 'ws-pill ws-pill--ok', REJECTED: 'ws-pill ws-pill--off', CANCELLED: 'ws-pill ws-pill--off', EXPIRED: 'ws-pill ws-pill--off', FAILED: 'ws-pill ws-pill--danger' };

const STEP = {
  approve: { title: 'Approve', what: (a) => `${a.customer}: ${a.summary}. It is set on the customer as soon as you approve, in your name, with ${a.askedBy}’s request on the record. If the customer’s plan was changed since it was asked, nothing is set and you are told why.`, done: 'Approved and set on the customer.', optional: true },
  reject: { title: 'Turn down', what: (a) => `${a.customer}: ${a.summary}. Nothing changes for the customer. ${a.askedBy} sees your reason.`, done: 'Turned down.', optional: false },
};

export function Approvals({ openCustomer, views, id, back, backLabel = 'All approvals' }) {
  const [{ tab, page }, setView] = useQueueView(id ? undefined : views, 'approvals', 'all', { tab: 'PENDING', page: 0 });
  const fetchPage = useCallback(() => id ? opsApprovals('all', 0, id) : opsApprovals(tab, page), [tab, page, id]);
  const { data: d, error, reload: load } = useQueue(fetchPage, 'load the approvals');
  const [step, setStep] = useState(null);
  const [limitOpen, setLimitOpen] = useState(false);
  const [limit, setLimit] = useState('');
  const rowBusy = useRowBusy();

  const changeTab = tab => setView({ tab, page: 0 });
  const doStep = async (note) => {
    const r = await opsApprovalStep(step.a.id, step.k, note);
    if (r?.invoiceProblem) notify.info(`${STEP[step.k].done} ${r.invoiceProblem}`);
    else notify.success(STEP[step.k].done);
    setStep(null);
    load();
  };
  const withdraw = async (a) => {
    if (rowBusy.busy(a.id)) return;
    const ok = await confirmDialog({
      title: `Withdraw the request for ${a.customer}?`,
      message: `${a.summary}. Nothing is set on the customer, and a colleague can no longer approve it. To set it later you ask again.`,
      confirmLabel: 'Withdraw request',
      cancelLabel: 'Keep it waiting',
    });
    if (!ok) return;
    await rowBusy.run(a.id, async () => {
      try {
        await opsApprovalStep(a.id, 'withdraw');
        notify.success('Withdrawn. Nothing changed for the customer.');
        countsChanged();
        load();
      } catch (e) {
        notify.error(errorWords(e, 'withdraw the request'));
      }
    });
  };
  const saveLimit = async (reason) => {
    if (!limitOk) return;
    await opsApprovalLimit(Number(limit), reason);
    notify.success(`Discounts over ${Number(limit)}% now need a second person.`);
    setLimitOpen(false);
    load();
  };
  const rows = d?.approvals || [];
  const limitOk = /^\d{1,2}$/.test(limit) && Number(limit) <= 90;

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead
          crumbs={['Trust']}
          title="Approvals"
          description={d ? `Deals over ${d.limit}% off, and apps given free or cheaper by hand, wait here until someone other than the person who asked approves them.` : 'Deals over the limit, and apps given free by hand, wait here for a second person.'}
          counts={d ? `${d.waiting} waiting · Limit ${d.limit}% · Requests expire after ${d.expiresHours} hours` : null}
          actions={
            d?.canChangeLimit ? (
              <button
                type="button"
                className="ws-btn ws-btn--quiet"
                onClick={() => {
                  setLimit(String(d.limit));
                  setLimitOpen(true);
                }}
              >
                Change the limit
              </button>
            ) : null
          }
        />
        {id ? <div><button type="button" className="ws-btn ws-btn--quiet" onClick={back}>{backLabel}</button></div> : <Tabs
          label="Which requests"
          value={tab}
          onChange={changeTab}
          tabs={[
            ['PENDING', `Waiting${d && tab === 'PENDING' ? ` (${d.waiting})` : ''}`],
            ['DONE', 'Decided'],
            ['EXPIRED', 'Expired'],
          ]}
        />}
        <Err onRetry={d ? null : load}>{error}</Err>
        {!d && !error ? (
          <Loading />
        ) : d && !rows.length ? (
          <Empty>{id ? 'This approval could not be found.' : tab === 'PENDING' ? 'Nothing is waiting. A deal over the limit, or apps given free by hand, comes here when Finance asks for it.' : tab === 'DONE' ? 'Nothing has been decided yet.' : 'No request has expired.'}</Empty>
        ) : d ? (
          <ul className="ws-list ws-list--ground ops-approval-list" aria-label="Requests">
            {rows.map((a) => (
              <li key={a.id}>
                <div className="ws-item ws-item--wrap" style={{ alignItems: 'flex-start' }}>
                  <span className="ws-item-text">
                    <span className="ws-item-title">
                      {a.accountId ? (
                        <button type="button" className="ws-name-link" onClick={() => openCustomer(a.accountId)}>
                          {a.customer}
                        </button>
                      ) : (
                        'A customer'
                      )}
                      {a.kindWord ? <span> · {a.kindWord}</span> : null}
                      {a.discountPercent != null ? <span className="tabular-nums"> · {a.kind === 'GRANT' && a.discountPercent === 100 ? 'free' : `${a.discountPercent}% off`}</span> : null}
                    </span>
                    <span className="ws-item-sub" style={{ color: 'rgb(var(--ws-ink))' }}>
                      {a.summary}
                    </span>
                    <span className="ws-item-sub">
                      Asked by {a.mine ? 'you' : a.askedBy}, {when(a.createdAt)}. Why: {a.reason}
                    </span>
                    <span className="ws-item-sub">
                      <span className={PILL[a.status] || 'ws-pill'}>{a.statusWord}</span>
                      {a.status === 'PENDING' ? ` · until ${when(a.expiresAt)}` : ''}
                      {a.decidedBy && a.status !== 'CANCELLED' ? ` · by ${a.decidedBy}, ${when(a.decidedAt)}` : ''}
                      {a.decisionNote ? ` · “${a.decisionNote}”` : ''}
                      {a.result?.error ? ` · ${a.result.error}` : ''}
                    </span>
                    {a.status === 'PENDING' && a.mine ? <span className="ws-item-sub">Waiting for a colleague. You cannot approve your own request.</span> : null}
                  </span>
                  {a.canDecide || a.canWithdraw ? (
                    <span className="ws-item-actions inline-flex flex-wrap gap-2">
                      {a.canDecide ? (
                        <>
                          <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setStep({ k: 'approve', a })} aria-label={`Approve the request for ${a.customer}`}>
                            Approve
                          </button>
                          <button type="button" className="ws-btn ws-btn--danger-quiet" onClick={() => setStep({ k: 'reject', a })} aria-label={`Turn down the request for ${a.customer}`}>
                            Turn down
                          </button>
                        </>
                      ) : null}
                      {a.canWithdraw ? (
                        <Button plain className="ws-btn ws-btn--quiet" loading={rowBusy.busy(a.id)} onClick={() => withdraw(a)} aria-label={`Withdraw the request for ${a.customer}`}>
                          Withdraw
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {d && <Pager page={page} pages={Math.ceil(d.total / d.pageSize)} onPage={page => setView({ tab, page })} />}
      </div>
      <ReasonDrawer
        open={Boolean(step)}
        title={step ? `${STEP[step.k].title}: ${step.a.customer}` : ''}
        what={step ? STEP[step.k].what(step.a) : ''}
        confirmLabel={step ? STEP[step.k].title : ''}
        tone={step?.k === 'reject' ? 'danger' : 'primary'}
        reasonOptional={step ? STEP[step.k].optional : false}
        onClose={() => setStep(null)}
        onConfirm={doStep}
      />
      <ReasonDrawer open={limitOpen} title="Approval limit" confirmLabel="Save limit" ready={limitOk} dirty={Boolean(d) && limit !== String(d.limit)} onClose={() => setLimitOpen(false)} onConfirm={saveLimit}>
        <div className="grid gap-1">
          <label htmlFor="approval-limit" className="text-sm font-semibold">
            Require approval above this discount (%)
          </label>
          <input id="approval-limit" className="ui-input tabular-nums" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} aria-invalid={!limitOk} aria-describedby="approval-limit-hint" style={{ maxWidth: '8rem' }} />
          {!limitOk && <span role="alert">Enter a whole percentage from 0 to 90.</span>}
          <span id="approval-limit-hint" className="ws-card-blurb">
            At 0%, every discount needs approval. Permanent free access always needs approval.
          </span>
        </div>
      </ReasonDrawer>
    </div>
  );
}
