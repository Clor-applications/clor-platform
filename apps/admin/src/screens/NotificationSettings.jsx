import React, { useState } from 'react';
import { Save } from '@ui/components/ui/lineIcons';

import { getEmailSwitches, saveEmailSwitches } from '@ui/api/notifications';
import { emoji } from '@ui/components/ui/emoji';
import { notify } from '@ui/components/ui/notify';
import useRequest from '@ui/components/ui/useRequest';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { emailGroups } from '@ui/notifications/emailApps';
import { usePermissions } from '@ui/permissions/usePermissions';
import { readOnlyFor } from '@ui/permissions/WriteGuard';
import { errorWords } from '@ui/utils/errorWords';
import { AppMark, Empty, LoadError, Loading, PageHead } from './wsKit';
import './workspace.css';

const PAGE_ICON = emoji('bell');
export const PERMISSION = 'SETTINGS::Company Profile::VIEW';

export default function NotificationSettings({ tenant }) {
  const settings = useRequest(async () => {
    const result = await getEmailSwitches();
    if (!Array.isArray(result?.events)) throw new Error('The email preferences could not be read.');
    return result.events;
  }, [tenant?.id]);
  const [draft, setDraft] = useState({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const readOnly = readOnlyFor(PERMISSION, usePermissions() || {});

  const saved = settings.data || [];
  const subscriptions = Array.isArray(tenant?.subscriptions) ? tenant.subscriptions : null;
  const groups = emailGroups(saved.map((event) => ({ ...event, enabled: draft[event.key] ?? event.enabled })), subscriptions);
  const visible = groups.flatMap((group) => group.events);
  const offCount = visible.filter((event) => !event.enabled).length;
  const previous = new Map(saved.map(({ key, enabled }) => [key, Boolean(enabled)]));
  const changes = visible.filter(({ key, enabled }) => Boolean(enabled) !== previous.get(key));
  const dirty = changes.length > 0;
  useUnsavedChanges(dirty);

  const discard = () => {
    setDraft({});
    setSaveError('');
  };

  const save = async () => {
    if (readOnly || saving || !dirty) return;
    setSaving(true);
    setSaveError('');
    try {
      await saveEmailSwitches(changes.map(({ key, enabled, extraRecipients }) => ({
        eventKey: key, enabled: Boolean(enabled), ...(extraRecipients !== undefined ? { extraRecipients } : {}),
      })));
      settings.setData((events) => events.map((event) => (
        changes.some(({ key }) => key === event.key) ? { ...event, enabled: draft[event.key] } : event
      )));
      setDraft({});
      notify.success('Email notifications saved.');
    } catch (error) {
      setSaveError(errorWords(error, 'save the email settings'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ws ws-email-preferences">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Apps', 'Email notifications']}
          icon={PAGE_ICON}
          title="Email notifications"
          counts={visible.length ? `${visible.length} optional ${visible.length === 1 ? 'email' : 'emails'} · ${offCount ? `${offCount} switched off` : 'All on'}` : null}
          meta={settings.data && (readOnly || dirty) ? <span role="status">{readOnly ? 'View only' : 'Unsaved changes'}</span> : null}
          actions={settings.data && visible.length && !readOnly ? (
            <>
              {dirty ? <button type="button" className="ws-btn ws-btn--quiet" disabled={saving} onClick={discard}>Discard changes</button> : null}
              <button type="button" className="ws-btn ws-btn--primary" disabled={!dirty || saving} onClick={save}>
                <Save size={16} aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : null}
        />

        {!settings.data && (settings.error ? (
          <LoadError onRetry={settings.reload}>{errorWords(settings.error, 'load the email settings')}</LoadError>
        ) : <Loading shape="rows" label="Loading email notifications…" />)}
        {saveError ? <LoadError>{saveError}</LoadError> : null}

        {settings.data ? (
          <>
            {groups.length ? groups.map(({ id, label, events }) => (
              <section key={id} className="ws-mail-group" aria-labelledby={`email-app-${id}`}>
                <div className="ws-mail-title">
                  <AppMark app={id} size={24} title="" />
                  <h2 id={`email-app-${id}`}>{label}</h2>
                  {events.length ? <span className="ws-mail-count ui-num">{events.filter((event) => event.enabled).length} of {events.length} on</span> : null}
                </div>
                {events.length ? (
                  <table className="ws-table ws-notification-matrix" aria-labelledby={`email-app-${id}`}>
                    <thead><tr><th scope="col">Event</th><th scope="col">Email</th></tr></thead>
                    <tbody>{events.map(event => <tr key={event.key}>
                      <th scope="row"><span>{event.label}</span>{event.description && <p className="ws-cell-sub">{event.description}</p>}</th>
                      <td><label>
                        <input className="ui-checkbox" type="checkbox" checked={Boolean(event.enabled)} disabled={readOnly || saving}
                          aria-label={event.label} onChange={e => { const enabled = e.target.checked; setDraft(current => ({ ...current, [event.key]: enabled })); }} />
                        <span aria-hidden="true">{event.enabled ? 'On' : 'Off'}</span>
                      </label></td>
                    </tr>)}</tbody>
                  </table>
                ) : <p className="ws-mail-empty">Nothing to switch off for {label}.</p>}
              </section>
            )) : <Empty icon={PAGE_ICON} compact>No optional email notifications are available for this company.</Empty>}

            <section className="ws-mail-always" aria-labelledby="email-always">
              <h2 id="email-always">Always sent</h2>
              <p>Sign-in links, password resets, invitations, offer letters, links to submit joining details, salary bank changes and employee letters such as absence notices.</p>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
