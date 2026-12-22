import React, { useId, useMemo, useRef, useState } from 'react';

import { PageHeader, SkeletonCard } from '../components/ui/Primitives';
import ErrorState from '../components/ui/ErrorState';
import useRequest from '../components/ui/useRequest';
import { notify } from '../components/ui/notify';
import { formatDate } from '../components/ui/DatePicker';
import { automationsApi } from './api';
import { errorWords } from '@ui/utils/errorWords.js';

/**
 * Settings → Automations, for any module (server: routes/automations.ts; the recipes are defined with
 * `defineRecipe` in services/people/engagement/automations.ts). What CLOR sends on its own, as plain
 * sentences: a switch, at most one number, who it goes to and how, when it runs, when it last sent and to
 * whom, and its history. Not a workflow builder. A switch or a number saves at once; who and how are
 * changed in a small editor under the row. A list on the page ground under one hairline per group.
 *
 *   <AutomationsList module="payroll" openScreen={openScreen} readOnlyNote="Payroll admins change these." />
 *
 * `renderHeader`: lets an app use its own page header with the current rules.
 */

const RECIPIENT_WORDS = { HR: 'HR', OWNER: 'Owner', MANAGER: 'Their manager' };
const CHANNEL_WORDS = { bell: 'In the app', app: 'Employee app', email: 'Email' };

const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
/* Mid-sentence ("Goes to Owner and their manager"), so the manager is lower case. */
const GONE = 'someone no longer a user';
/* A reader who may not change these sees "a named person" (value PERSON, no id): names are the editor's. */
const personWord = (t) => (t.gone ? GONE : t.value === 'PERSON' ? 'a named person' : t.label);
const toWords = (to) => (to || []).map((t) => (t.value.startsWith('PERSON') ? personWord(t) : t.value === 'MANAGER' ? 'their manager' : RECIPIENT_WORDS[t.value] || t.value));
/** Every saved choice is a named person who is no longer a user: the recipe's default hears instead. */
const fallsBack = (a) => Boolean(a.to?.length && a.to.every((t) => t.gone) && a.fallback);
/** "In the app and email". */
const channelWords = (channels) => andList((channels || []).map((c, i) => (i ? (CHANNEL_WORDS[c] || c).toLowerCase() : CHANNEL_WORDS[c] || c)));

/** The sentence with its number in place: "Remind managers of leave waiting [2] days". */
function Sentence({ a, editing, value, onValue, onCommit, onCancel, busy, errorId }) {
  const [before, after] = a.sentence.split('{n}');
  if (after === undefined) return <span>{a.sentence}</span>;
  const days = after.match(/^\s+\S+/)?.[0] || '';
  return (
    <span>
      {before}
      <span className="ui-automation-days">
        {editing ? (
          <input type="number" inputMode="numeric" min={a.range.min} max={a.range.max} step={1} aria-label={`Days: ${a.sentence.replace('{n}', '…')}`}
            className="ui-input mx-1 inline-block w-16 text-center tabular-nums" value={value} readOnly={busy} aria-describedby={errorId}
            onChange={(e) => onValue(e.target.value)} onBlur={onCommit} onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); onCommit(); }
              if (e.key === 'Escape') onCancel();
            }} />
        ) : <strong className="tabular-nums">{a.n}</strong>}
        {days}
      </span>
      {after.slice(days.length)}
    </span>
  );
}

function Switch({ checked, disabled, busy, onChange, label, showState }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} aria-disabled={busy || undefined}
      onClick={() => { if (!busy) onChange(!checked); }}
      className="ui-automation-toggle inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg disabled:opacity-50">
      {showState ? <span className="ui-automation-state" aria-hidden="true">{checked ? 'On' : 'Off'}</span> : null}
      <span aria-hidden="true" className={`ui-switch-track relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${checked ? 'bg-[rgb(var(--brand))]' : 'bg-[rgb(var(--border-strong))]'}`}>
        <span className={`ui-switch-thumb inline-block h-5 w-5 rounded-full bg-[rgb(var(--surface))] transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );
}

function lastLine(a, canEdit) {
  if (a.managedIn || !canEdit) return null;
  if (!a.lastRun) return a.on ? 'Nothing sent yet' : null;
  const names = a.lastRun.recipients || [];
  const who = names.length ? `: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : '';
  return `Last sent ${formatDate(a.lastRun.on)}, ${a.lastRun.count}${who}`;
}

/** Who and how, changed together and saved with one button. At least one of each stays. */
function WhoAndHow({ a, users, busy, onSave, onClose }) {
  /* A named person who is no longer a user is left out: saving drops them (the server does too). */
  const [to, setTo] = useState(() => (a.to || []).filter((t) => !t.gone).map((t) => t.value));
  const [channels, setChannels] = useState(() => [...(a.channels || [])]);
  const [error, setError] = useState('');
  const flip = (list, set, v) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const options = a.recipients?.options || [];
  const named = to.filter((v) => v.startsWith('PERSON:'));
  const nameOf = (v) => users.find((u) => `PERSON:${u.id}` === v)?.name || (a.to || []).find((t) => t.value === v)?.label || 'Someone no longer a user';
  const save = () => {
    if (a.recipients && !to.length) return setError('Choose at least one person to tell.');
    if (a.channelOptions && !channels.length) return setError('Keep at least one way to send it.');
    setError('');
    return onSave({ ...(a.recipients ? { to } : {}), ...(a.channelOptions ? { channels } : {}) });
  };
  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      {a.recipients ? (
        <fieldset>
          <legend className="ui-label">{a.recipients.label}</legend>
          <div className="flex flex-wrap gap-x-4">
            {options.filter((o) => o !== 'PERSON').map((o) => (
              <label key={o} className="flex min-h-[44px] items-center gap-2 text-sm sm:min-h-0 sm:py-1"><input type="checkbox" className="ui-checkbox" checked={to.includes(o)} onChange={() => flip(to, setTo, o)} />{RECIPIENT_WORDS[o] || o}</label>
            ))}
            {named.map((v) => (
              <label key={v} className="flex min-h-[44px] items-center gap-2 text-sm sm:min-h-0 sm:py-1"><input type="checkbox" className="ui-checkbox" checked onChange={() => flip(to, setTo, v)} />{nameOf(v)}</label>
            ))}
          </div>
          {options.includes('PERSON') && users.some((u) => !to.includes(`PERSON:${u.id}`)) ? (
            <select className="ui-select mt-2 w-full sm:w-64" aria-label="Add someone" value="" onChange={(e) => e.target.value && setTo([...to, e.target.value])}>
              <option value="">Add someone…</option>
              {users.filter((u) => !to.includes(`PERSON:${u.id}`)).map((u) => <option key={u.id} value={`PERSON:${u.id}`}>{u.name}</option>)}
            </select>
          ) : null}
        </fieldset>
      ) : null}
      {a.channelOptions ? (
        <fieldset>
          <legend className="ui-label">Send by</legend>
          <div className="flex flex-wrap gap-x-4">
            {a.channelOptions.map((c) => (
              <label key={c} className="flex min-h-[44px] items-center gap-2 text-sm sm:min-h-0 sm:py-1"><input type="checkbox" className="ui-checkbox" checked={channels.includes(c)} onChange={() => flip(channels, setChannels, c)} />{CHANNEL_WORDS[c] || c}</label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {error ? <p role="alert" className="ui-field-error">{error}</p> : null}
      <div className="flex gap-2">
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={busy} onClick={save}>Save</button>
        <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function History({ a, api }) {
  const req = useRequest(() => api.history(a.key), [a.key]);
  if (req.error) return <p className="ui-caption mt-2">History could not be read just now.</p>;
  if (!req.data) return <p className="ui-caption mt-2">Reading history…</p>;
  const rows = req.data.history || [];
  if (!rows.length) return <p className="ui-caption mt-2">Nothing sent yet.</p>;
  return (
    <ul className="mt-2 divide-y border-t" aria-label={`History: ${a.sentence.replace('{n}', String(a.n ?? ''))}`}>
      {rows.map((h) => (
        <li key={h.on} className="flex gap-3 py-2 text-sm">
          <span className="w-24 shrink-0 tabular-nums">{formatDate(h.on)}</span>
          <span className="w-8 shrink-0 text-right tabular-nums">{h.count}</span>
          <span className="min-w-0 flex-1 text-[rgb(var(--fg-muted))]">{(h.recipients || []).join(', ')}</span>
        </li>
      ))}
    </ul>
  );
}

function Row({ a, canEdit, busy, error, showState, users, api, onSave, openScreen }) {
  const [draft, setDraft] = useState(null);
  const [invalidDays, setInvalidDays] = useState('');
  const [open, setOpen] = useState('');
  const messageId = useId();
  const editable = canEdit && !a.managedIn;
  const message = invalidDays || error;
  const reset = () => {
    setDraft(null);
    setInvalidDays('');
  };
  const commit = async () => {
    if (busy || draft === null) return;
    const v = Number(draft);
    if (!draft.trim() || !Number.isInteger(v) || v < a.range.min || v > a.range.max) {
      setDraft(null);
      if (showState) setInvalidDays(`Enter a whole number from ${a.range.min} to ${a.range.max} days.`);
      else notify.error(`Choose ${a.range.min} to ${a.range.max} days.`);
      return;
    }
    if (v !== a.n) await onSave(a.key, { n: v });
    reset();
  };
  const who = a.to ? `${a.recipients?.label || 'Goes to'} ${andList(toWords(a.to))}${fallsBack(a) ? `, so ${andList(a.fallback.map((f) => RECIPIENT_WORDS[f] || f))} hears instead` : ''}` : null;
  const how = channelWords(a.channels);
  const choosable = editable && (a.recipients || a.channelOptions);
  const label = a.sentence.replace('{n}', String(a.n ?? ''));
  return (
    <li className="ui-automation-rule py-3">
      <div className="ui-automation-line flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="ui-automation-sentence text-sm">
            <Sentence a={a} editing={editable && a.range} value={draft ?? String(a.n ?? '')} busy={busy} errorId={message ? messageId : undefined}
              onValue={(value) => { setDraft(value); setInvalidDays(''); }} onCommit={commit} onCancel={reset} />
          </p>
          <p className="ui-caption">
            {a.managedIn ? (
              <>{a.on ? 'On' : 'Off'}, set under {openScreen ? <button type="button" className="ui-link" onClick={() => openScreen(a.managedIn.screen)}>{a.managedIn.label}</button> : a.managedIn.label}</>
            ) : [a.when, a.on && a.nextRun && a.nextRun !== a.when ? `next: ${a.nextRun.toLowerCase()}` : null, lastLine(a, canEdit)].filter(Boolean).join(' · ')}
          </p>
          {!a.managedIn ? (
            /* Who and how, then the row's two small actions on the same line: one line per row, not three. */
            <div className="flex flex-wrap items-center gap-x-3">
              {who || how ? <p className="ui-caption">{[who, how].filter(Boolean).join(' · ')}</p> : null}
              {editable ? (
                <span className="flex gap-3">
                  {choosable ? (
                    <button type="button" className="ui-link inline-flex min-h-[44px] items-center text-xs sm:min-h-0" aria-expanded={open === 'edit'}
                      aria-label={showState ? `Edit delivery for ${label}` : `Change who and how: ${label}`} onClick={() => setOpen(open === 'edit' ? '' : 'edit')}>
                      {showState ? 'Edit delivery' : 'Change'}
                    </button>
                  ) : null}
                  <button type="button" className="ui-link inline-flex min-h-[44px] items-center text-xs sm:min-h-0" aria-expanded={open === 'history'} aria-label={`History: ${label}`} onClick={() => setOpen(open === 'history' ? '' : 'history')}>History</button>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <Switch checked={a.on} disabled={!editable} busy={busy} label={label} showState={showState} onChange={(on) => {
          setInvalidDays('');
          onSave(a.key, { on });
        }} />
      </div>
      {busy ? <p role="status" className="ui-automation-feedback ui-caption">Saving…</p> : null}
      {message ? <p role="alert" id={messageId} className="ui-automation-feedback ui-field-error">{message}</p> : null}
      {open === 'edit' ? <WhoAndHow a={a} users={users} busy={busy} onClose={() => setOpen('')} onSave={async (patch) => { if (await onSave(a.key, patch)) setOpen(''); }} /> : null}
      {open === 'history' ? <History a={a} api={api} /> : null}
    </li>
  );
}

export default function AutomationsList({ module = 'people', title = 'Automations', openScreen, readOnlyNote = 'Only an admin changes these.', api: given, renderHeader, ReviewRow }) {
  const api = useMemo(() => given || automationsApi(module), [given, module]);
  const req = useRequest(() => api.load(), [api]);
  const writing = useRef(new Set());
  const [writes, setWrites] = useState({});
  const showState = module === 'workspace';
  const automations = req.data?.automations || [];
  const shell = (body) => (
    <div className="ui-automation-list space-y-6 max-w-2xl">
      {renderHeader ? renderHeader(automations) : <PageHeader title={title} />}
      {body}
    </div>
  );
  if (req.error && (!req.data || ReviewRow)) return shell(<ErrorState error={req.error} onRetry={req.reload} compact={showState} />);
  const checking = Boolean(ReviewRow && req.refreshing);
  const savingAny = Object.values(writes).some(row => row?.busy);
  if (!req.data) return shell(<div role="status" aria-label="Loading automations"><SkeletonCard lines={5} /></div>);
  const { canEdit } = req.data;
  const users = req.data.users || [];
  const groups = [...new Set(automations.map((a) => a.group))];
  // A fresh read resolves an uncertain write. Keep the old controls out of
  // reach until it finishes, including if access to this company changed.
  const reloadReviewed = () => {
    if (writing.current.size || req.refreshing) return;
    setWrites(previous => {
      const next = { ...previous };
      for (const rule of automations) if (rule.version != null) delete next[rule.key];
      return next;
    });
    req.reload();
  };
  /** Saves one recipe's change; true when it went. */
  const save = async (key, patch) => {
    if ((ReviewRow && req.refreshing) || writing.current.has(key)) return false;
    writing.current.add(key);
    setWrites((state) => ({ ...state, [key]: { busy: true } }));
    let error = '';
    try {
      const out = await api.save({ [key]: patch });
      const saved = out.automations?.find((a) => a.key === key);
      if (!saved || (patch.version != null && (saved.version !== patch.version + 1 || saved.on !== patch.on))) {
        throw new Error('The updated rule could not be read. Reload the page to check it.');
      }
      // The server returns every rule. Keep a late reply from replacing another row's confirmed change.
      req.setData((data) => ({
        ...data,
        automations: data.automations.map((a) => (a.key === key ? saved : a)),
        users: out.users || data.users,
      }));
      notify.success(patch.on === undefined ? 'Saved.' : `${saved.on ? 'On' : 'Off'}: ${saved.sentence.replace('{n}', String(saved.n ?? ''))}.`);
      return true;
    } catch (reason) {
      const uncertain = patch.version != null && (!reason?.status || reason.status === 408 || reason.status >= 500);
      error = uncertain ? 'We could not confirm the change. Check the saved rule before trying again.'
        : reason?.status === 409 ? 'Someone changed this rule. Reload the saved version before editing.' : errorWords(reason, 'save the automation');
      if (!showState) notify.error(error);
      return false;
    } finally {
      writing.current.delete(key);
      setWrites((state) => ({ ...state, [key]: showState && error ? { error } : undefined }));
    }
  };
  return shell(
    <>
      {!canEdit ? <p className="ui-caption">{readOnlyNote}</p> : showState && automations.length ? <p className="ui-automation-help ui-caption">{ReviewRow ? 'Preview changes before publishing access reminders. Other switches save immediately.' : 'Switches save immediately. Day counts save when you press Enter or leave the field.'}</p> : null}
      {!automations.length ? <p className="ui-caption">Nothing runs on its own here yet.</p> : null}
      {checking && <p role="status">Checking saved rules…</p>}
      <div className="ui-automation-groups space-y-6" hidden={checking}>
        {groups.map((g) => (
          <section key={g} aria-labelledby={`auto-${module}-${g}`}>
            <h2 id={`auto-${module}-${g}`} className="ui-t-sec">{g}</h2>
            <ul className="divide-y border-t">
              {automations.filter((a) => a.group === g).map((a) => ReviewRow && a.version != null ? (
                <ReviewRow key={a.key + ':' + a.version} rule={a} users={users} canEdit={canEdit}
                  busy={Boolean(writes[a.key]?.busy)} checkingBlocked={savingAny}
                  error={writes[a.key]?.error} onSave={save} reload={reloadReviewed} />
              ) : (
                <Row key={a.key} a={a} canEdit={canEdit} busy={Boolean(writes[a.key]?.busy)} error={writes[a.key]?.error}
                  showState={showState} users={users} api={api} onSave={save} openScreen={openScreen} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>,
  );
}
