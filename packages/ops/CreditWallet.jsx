import React, { useEffect, useState } from 'react';

import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { ChooseCustomer } from './ChooseCustomer';
import { opsAdjustCredits, opsCredits } from './api';
import { Err, Loading, ReasonDrawer, errorWords, may, when } from './kit';
import { inr, toPaise } from './money';

const MOVEMENT = { GRANT: 'Credits added', REMOVE: 'Credits removed', INVOICE: 'Used on invoice' };

export function CreditWallet({ me, go, accountId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [adjust, setAdjust] = useState(null);
  const [amount, setAmount] = useState('');
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!accountId) return undefined;
    let live = true;
    opsCredits(accountId).then((reply) => { if (live) setData(reply); })
      .catch((failure) => { if (live) setError(errorWords(failure, 'load credits')); });
    return () => { live = false; };
  }, [accountId]);

  const begin = (kind) => {
    setAmount('');
    setAdjust({ kind, id: crypto.randomUUID() });
  };
  const paise = toPaise(amount);
  const removing = adjust?.kind === 'REMOVE';
  const ready = paise > 0 && (!removing || paise <= (data?.balance ?? 0));
  return <>
    <PageHead title="Subscription credits"
      description="Manage credits that can be used to pay CLOR subscription invoices."
      actions={accountId ? <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('wallet')}>Choose another customer</button> : null}
    />
    {!accountId ? <ChooseCustomer onSelect={(id) => go('wallet', {}, id)} /> : null}
    <Err>{error}</Err>
    {accountId && !data && !error ? <Loading /> : null}
    {feedback ? <p className="ws-notice" role="status">{feedback}</p> : null}
    {data ? <>
      <Panel title={data.account.name}>
        <p>Available credits <strong>{inr(data.balance)}</strong></p>
        {may(me.role, 'BILLING') ? <div className="flex flex-wrap gap-2">
          <button type="button" className="ws-btn ws-btn--primary" onClick={() => begin('GRANT')}>Add credits</button>
          <button type="button" className="ws-btn ws-btn--quiet" disabled={!data.balance} onClick={() => begin('REMOVE')}>Remove credits</button>
          <button type="button" className="ws-btn ws-btn--quiet" onClick={() => go('invoices')}>Open invoices</button>
        </div> : null}
      </Panel>
      <Panel title="Credit activity">
        {data.entries.length ? <div className="ws-table-wrap"><table className="ws-table">
          <thead><tr><th>When</th><th>Action</th><th>Reason</th><th className="num">Amount</th></tr></thead>
          <tbody>{data.entries.map((entry) => <tr key={entry.id}>
            <td>{when(entry.createdAt)}</td>
            <td>{entry.invoiceId ? <button type="button" className="ws-link" onClick={() => go('invoices', {}, entry.invoiceId)}>Open paid invoice</button> : MOVEMENT[entry.kind]}</td>
            <td>{entry.reason}</td>
            <td className="num">{inr(entry.amount)}</td>
          </tr>)}</tbody>
        </table></div> : <p>No credit activity yet.</p>}
      </Panel>
    </> : null}
    <ReasonDrawer open={Boolean(adjust)} title={removing ? 'Remove subscription credits' : 'Add subscription credits'}
      what={data?.account.name} confirmLabel={removing ? 'Remove credits' : 'Add credits'} ready={ready}
      onClose={() => setAdjust(null)} onConfirm={async (reason) => {
        const reply = await opsAdjustCredits(accountId, { ...adjust, amount: paise, reason });
        setData(reply);
        setAdjust(null);
        setFeedback(removing ? 'Credits removed.' : 'Credits added.');
      }}>
      <label className="platform-check-toolbar">Amount in rupees
        <input className="ui-input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
    </ReasonDrawer>
  </>;
}
