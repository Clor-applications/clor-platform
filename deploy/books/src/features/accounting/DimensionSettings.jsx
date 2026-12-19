import { selectedDimensionOrg } from '../../api/dimensions';
import React, { useEffect, useState } from 'react';
import { PageHeader } from '../../components/ui/Primitives';
import { listDimensions, saveDimensionSettings } from '../../api/dimensions';
import { notify } from '../../components/ui/notify';
import CentrePicker from '../../components/pickers/CentrePicker';

const kinds = [
  ['COST_CENTRE', 'Cost Centres', 'Track spend by team, project, or activity.'],
  ['PROFIT_CENTRE', 'Profit Centres', 'Measure revenue and profit by business line.'],
];
const defaults = { enabled: false, mandatory: false, headerAllocation: true, lineAllocation: true, multipleAllocations: false, automaticRules: false, defaultDimensionId: null };

function Card({ title, description, value, centres, onChange, onSave, saving, canEdit }) {
  const change = (key, next) => onChange({ ...value, [key]: next });
  const check = (key, label, detail) => <label className="flex items-start gap-3 py-2 cursor-pointer"><input type="checkbox" className="mt-1 accent-orange-600" checked={Boolean(value[key])} disabled={!canEdit} onChange={(e) => change(key, e.target.checked)} /><span><span className="block font-medium">{label}</span><span className="ui-caption">{detail}</span></span></label>;
  return <section className="ui-card p-4 space-y-2" aria-label={title}>
    <div className="flex items-start justify-between gap-3"><div><h2 className="ui-t-sec">{title}</h2><p className="ui-caption">{description}</p></div><span className={`ui-pill ${value.enabled ? 'ui-pill-pos' : ''}`}>{value.enabled ? 'Enabled' : 'Disabled'}</span></div>
    {!value.enabled && <p className="ui-caption border-t pt-2">Enable this under Features → Organisation to configure it.</p>}
    {value.enabled && <>
      <div className="grid md:grid-cols-2 gap-x-6 border-t pt-2">
        {check('mandatory', 'Mandatory allocation', 'Require a centre on eligible accounting lines.')}
        {check('multipleAllocations', 'Multiple allocations', 'Split one line by percentage or amount.')}
        {check('headerAllocation', 'Header selection', 'Apply a default to document lines.')}
        {check('lineAllocation', 'Line selection', 'Allow a different centre on each line.')}
        {check('automaticRules', 'Automatic rules', 'Use configured rules when there is no manual choice.')}
      </div>
      <div className="border-t pt-3"><label className="ui-label block mb-1">Default centre</label><CentrePicker centres={centres} value={value.defaultDimensionId || ''} disabled={!canEdit} onChange={(id) => change('defaultDimensionId', id || null)} ariaLabel={`${title} default centre`} placeholder="None" emptyLabel="None" /></div>
    </>}
    {canEdit && value.enabled && <div className="flex justify-end border-t pt-3"><button type="button" className="ui-btn ui-btn-primary" disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save Changes'}</button></div>}
  </section>;
}

export default function DimensionSettings({ currentCompany, canEdit = false, onBack = null }) {
  const [settings, setSettings] = useState({});
  const [centres, setCentres] = useState({});
  const [saving, setSaving] = useState('');
  const [loadError, setLoadError] = useState('');
  const orgId = selectedDimensionOrg(currentCompany);

  useEffect(() => {
    let live = true;
    setSettings({}); setCentres({}); setLoadError('');
    if (!orgId) return undefined;
    Promise.all(kinds.map(async ([kind]) => {
      const data = await listDimensions(kind, orgId);
      return [kind, { ...defaults, ...(data.settings || {}) }, data.centres || []];
    })).then((rows) => { if (!live) return; setSettings(Object.fromEntries(rows.map(([kind, value]) => [kind, value]))); setCentres(Object.fromEntries(rows.map(([kind, , list]) => [kind, list]))); })
      .catch((error) => { if (live) setLoadError(String(error?.message || error)); });
    return () => { live = false; };
  }, [orgId]);

  const save = async (kind) => {
    const value = settings[kind];
    if (!value) return;
    setSaving(kind);
    try {
      const body = Object.fromEntries(Object.keys(defaults).map((key) => [key, value[key] ?? defaults[key]]));
      const data = await saveDimensionSettings(kind, body, orgId);
      setSettings((previous) => ({ ...previous, [kind]: { ...defaults, ...data.settings } }));
      notify.success('Settings saved for this company');
    } catch (error) { notify.error(String(error?.message || error)); }
    finally { setSaving(''); }
  };

  return <div className="space-y-3"><PageHeader entity="branch" title="Cost & Profit Centre Settings" actions={onBack ? <button type="button" className="ui-btn ui-btn-secondary" onClick={onBack}>Back to centres</button> : null} />{!orgId ? <p role="status">Select a company to view its centre settings.</p> : loadError ? <p role="alert">{loadError}</p> : !Object.keys(settings).length ? <p role="status">Loading centre settings…</p> : <div className="grid gap-3 xl:grid-cols-2">{kinds.map(([kind, title, description]) => <Card key={kind} title={title} description={description} value={settings[kind] || defaults} centres={centres[kind] || []} saving={saving === kind} canEdit={canEdit} onChange={(value) => setSettings((previous) => ({ ...previous, [kind]: value }))} onSave={() => save(kind)} />)}</div>}</div>;
}
