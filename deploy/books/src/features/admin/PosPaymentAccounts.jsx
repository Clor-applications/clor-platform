import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { SkeletonCard } from '../../components/ui/Primitives';
import { confirmDialog } from '../../components/ui/notify';
import {
  getPosTenderAccounts, setPosTenderAccount, clearPosTenderAccount,
  savePaymentOption, removePaymentOption, setPaymentEnabled,
} from '../../api/posTenderAccounts';

const types = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card' };

export default function PosPaymentAccounts({ currentCompany, branchLabel, branchId, onOptionsChanged }) {
  const [data, setData] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setError('');
    setData(null);
    setDraft(null);
    getPosTenderAccounts(branchId).then(result => {
      if (!cancelled) setData(result);
    }).catch(e => {
      if (!cancelled) setError(e.message || 'Could not load payment accounts.');
    });
    return () => { cancelled = true; };
  }, [branchId, currentCompany?.id]);

  useEffect(() => {
    if (!data) return;
    const configuredTenders = Object.keys(types).filter(key => {
      const mapping = data.tenders[key];
      return mapping?.status === 'DIRECT' && mapping.enabled && mapping.ledgerAccountId;
    });
    const paymentOptions = (data.paymentOptions || []).filter(o => o.enabled && o.ledgerAccountId);
    onOptionsChanged?.({ configuredTenders, paymentOptions });
  }, [data, onOptionsChanged]);

  if (!data) return error ? <div role="alert">{error}</div> : <SkeletonCard lines={4} />;
  const { tenders, eligibleAccounts, paymentOptions = [] } = data;
  const busy = saving || !!draft;
  const save = async action => {
    setSaving(true);
    setError('');
    try {
      const changes = await action();
      setData(prev => ({ ...prev, ...changes }));
      setDraft(null);
    } catch (e) {
      setError(e.message || 'Could not save this payment account.');
    } finally {
      setSaving(false);
    }
  };

  const choose = (tender, ledgerAccountId) => save(async () => ({
    tenders: ledgerAccountId
      ? await setPosTenderAccount({ tender, ledgerAccountId, branchId })
      : await clearPosTenderAccount(tender, branchId),
  }));
  const paymentSwitch = (tender, mapping) => {
    const enabled = !!(mapping?.ledgerAccountId && mapping.enabled);
    return <button type="button" role="switch" aria-checked={enabled}
      aria-label={mapping?.name || types[tender]} disabled={busy || !mapping?.ledgerAccountId}
      className={'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:ring-2 disabled:opacity-50 ' +
        (enabled ? 'bg-[rgb(var(--brand))]' : 'bg-zinc-300')}
      onClick={() => save(() => setPaymentEnabled({ tender, id: mapping.id, enabled: !enabled, branchId }))}>
      <span className={'absolute h-4 w-4 rounded-full bg-white shadow-sm transition-transform ' +
        (enabled ? 'translate-x-[18px]' : 'translate-x-[2px]')} />
    </button>;
  };
  const remove = async option => {
    if (await confirmDialog({ title: 'Remove ' + option.name + '?', message: 'Past receipts will stay unchanged.', confirmLabel: 'Remove' })) {
      await save(async () => ({ paymentOptions: await removePaymentOption(option.id, branchId) }));
    }
  };
  const edit = option => {
    setError('');
    setDraft(option);
  };
  const submit = event => {
    event.preventDefault();
    if (saving || !draft.name.trim() || !draft.ledgerAccountId) return;
    save(async () => ({ paymentOptions: await savePaymentOption({ ...draft, name: draft.name.trim() }, branchId) }));
  };
  const ledgerSelect = (tender, value, onChange, editing = false) => {
    const kind = tenders[tender]?.controlKind || (tender === 'CASH' ? 'CASH' : 'BANK');
    const options = eligibleAccounts.filter(a => a.controlKind === kind);
    return <select className="ui-select w-full min-w-0" aria-label={editing ? 'Ledger' : types[tender] + ' account'}
      disabled={saving || (!editing && busy)} value={value || ''} required={editing}
      onChange={event => onChange(event.target.value)}>
      <option value="">{editing ? 'Select ' + kind.toLowerCase() + ' ledger' : 'Not configured'}</option>
      {options.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
    </select>;
  };

  return <section className="ui-card space-y-2">
    <div className="ui-page-heading flex items-center justify-between gap-2">
      <h2 className="ui-t-sec">{branchLabel ? branchLabel + ' \u00b7 ' : ''}Payment accounts</h2>
      {!draft && <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={busy}
        onClick={() => edit({ name: '', tender: 'UPI', ledgerAccountId: '' })}>
        <Plus size={15} aria-hidden="true" /> Add payment account
      </button>}
    </div>
    {draft && <form onSubmit={submit} className="flex flex-wrap items-end gap-2 p-2">
      <label className="flex-1 min-w-40"><span className="ui-label">Payment name</span>
        <input className="ui-input w-full" required maxLength={40} placeholder="e.g. PhonePe" value={draft.name}
          disabled={saving} onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label className="w-28"><span className="ui-label">Type</span>
        <select className="ui-select w-full" value={draft.tender} disabled={saving}
          onChange={event => setDraft({ ...draft, tender: event.target.value, ledgerAccountId: '' })}>
          {Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <div className="flex-1 min-w-48"><span className="ui-label">Ledger</span>
        {ledgerSelect(draft.tender, draft.ledgerAccountId, ledgerAccountId => setDraft({ ...draft, ledgerAccountId }), true)}
      </div>
      <button className="ui-btn ui-btn-secondary" type="button" disabled={saving} onClick={() => edit(null)}>Cancel</button>
      <button className="ui-btn ui-btn-primary" disabled={saving || !draft.name.trim() || !draft.ledgerAccountId}>Save</button>
    </form>}
    {error && <div className="px-2 text-sm text-[rgb(var(--neg))]" role="alert">{error}</div>}
    {!eligibleAccounts.length && <p className="ui-subtle px-2">Add a cash or bank ledger in Chart of Accounts.</p>}
    <table className="ui-table w-full table-fixed" aria-label="Payment accounts">
      <thead><tr><th className="w-1/3">Payment account</th><th>Ledger</th><th className="w-24 text-center">Enabled</th>
        {paymentOptions.length > 0 && <th className="w-32" aria-label="Actions" />}</tr></thead>
      <tbody>
        {Object.entries(types).map(([key, label]) => <tr key={key}>
          <td>{label}</td>
          <td>{ledgerSelect(key, tenders[key]?.ledgerAccountId, id => choose(key, id))}</td>
          <td className="text-center">{paymentSwitch(key, tenders[key])}</td>
          {paymentOptions.length > 0 && <td />}
        </tr>)}
        {paymentOptions.map(option => <tr key={option.id}>
          <td className="break-words">{option.name} <span className="ui-muted text-xs ml-1">{types[option.tender]}</span></td>
          <td>{eligibleAccounts.find(a => a.id === option.ledgerAccountId)?.name || 'Not configured'}</td>
          <td className="text-center">{paymentSwitch(option.tender, option)}</td>
          <td><div className="flex justify-end gap-3">
            <button type="button" className="ui-link" disabled={busy} onClick={() => edit(option)}>Edit</button>
            <button type="button" className="ui-link" disabled={busy} onClick={() => remove(option)}>Remove</button>
          </div></td>
        </tr>)}
      </tbody>
    </table>
  </section>;
}
