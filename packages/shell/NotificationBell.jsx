import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlarmClock, Bell, BellOff, Check, X } from '@ui/components/ui/lineIcons';

import { Popover } from '@base-ui/react/popover';
import { getInbox, getMutes, markAllRead, markRead, setMute, snoozeNotice } from '@ui/api/notifications';

import { notify } from '@ui/components/ui/notify';

import { kindLabel } from './notificationKinds';

/* Books keeps its text cross; every other app draws the Lucide one the rest of the panel uses. */
const inBooks = () => typeof document !== 'undefined' && document.documentElement.dataset.palette === 'indigo';

/**
 * The bell every app shares. One inbox per person per company, read every
 * minute and when the dropdown opens; a notification opens the screen it is
 * about through `onOpen(link)`, which the shell resolves across apps.
 */

/* The app a notice belongs to, from the first part of its kind. Platform notices (approvals, readers, connectors, directory sync) are the Workspace's. */
const kindApp = (kind = '') => {
  const head = String(kind).split('.')[0];
  return ['people', 'payroll', 'attendance'].includes(head) ? head : 'admin';
};
const KIND_MARK = { people: 'Pe', payroll: 'Pa', attendance: 'At', admin: 'Wo' };

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
};

/**
 * `waiting` is the one waiting number the app's rail shows (requests to approve
 * plus the reader's own open tasks): the badge says it, so the bell, Home and
 * the Inbox never disagree. Unread notices stay the list underneath.
 */
export default function NotificationBell(props) {
  return <CompanyBell key={props.tenantKey} {...props} />;
}

// Derive each pending change from the last confirmed inbox. Removing a failed
// change never restores a stale snapshot over another successful change.
function applyChange(inbox, { type, id }) {
  const all = type === 'all';
  const unread = all ? 0 : Math.max(0, inbox.unread - Number(inbox.items.some((n) => n.id === id && !n.readAt)));
  const items = type === 'snooze'
    ? inbox.items.filter((n) => n.id !== id)
    : inbox.items.map((n) => (!n.readAt && (all || n.id === id) ? { ...n, readAt: true } : n));
  return { ...inbox, items, unread };
}

function CompanyBell({ tenantKey, onOpen, icon: Icon = Bell, waiting = 0, onOpenWaiting }) {
  const [inbox, setInbox] = useState({ unread: 0, items: [], failed: false });
  const [pending, setPending] = useState([]);
  const { items, unread, failed } = pending.reduce(applyChange, inbox);
  const [open, setOpen] = useState(false);
  const [mutes, setMutes] = useState([]);
  const sequence = useRef(0);
  const inFlight = useRef(0);
  const mounted = useRef(false);

  const load = useCallback(async () => {
    if (!tenantKey || inFlight.current) return;
    const mine = ++sequence.current;
    try {
      const d = await getInbox(30);
      if (mounted.current && mine === sequence.current) {
        setInbox({ unread: Number(d?.unread) || 0, items: Array.isArray(d?.notifications) ? d.notifications : [], failed: false });
      }
    } catch {
      if (mounted.current && mine === sequence.current) setInbox((s) => ({ ...s, failed: true }));
    }
  }, [tenantKey]);

  useEffect(() => {
    mounted.current = true;
    load();
    const i = setInterval(load, 60_000);
    return () => {
      mounted.current = false;
      clearInterval(i);
    };
  }, [load]);
  useEffect(() => {
    if (!open) return;
    load();
    getMutes().then(setMutes).catch(() => undefined);
  }, [open, load]);
  const toggleMute = (kind, muted) =>
    setMute(kind, muted)
      .then((list) => {
        setMutes(list);
        /* Muting is one click on a small icon, so it can be taken back from the toast. */
        if (muted) {
          notify.info(`${kindLabel(kind)} are not shown to you now.`, {
            action: { label: 'Undo', onClick: () => setMute(kind, false).then(setMutes).catch(() => notify.error('Could not show them again. Try once more.')) },
          });
        }
      })
      .catch(() => notify.error(muted ? 'Could not stop showing those. Try again.' : 'Could not show those again. Try again.'));

  const waitingN = Number(waiting) || 0;
  /* The badge counts distinct unread notices (the server reads a stacked daily digest as one); what needs this person's action is the first line of the list. */
  const badge = unread;
  const badgeLabel = `${unread} unread`;

  const update = async (change, save, failure) => {
    sequence.current++;
    inFlight.current++;
    setPending((list) => [...list, change]);
    try {
      await save();
      if (mounted.current) setInbox((current) => applyChange(current, change));
    } catch {
      if (mounted.current) notify.error(failure);
    } finally {
      inFlight.current--;
      if (mounted.current) {
        setPending((list) => list.filter((item) => item !== change));
        if (!inFlight.current) load();
      }
    }
  };

  const openOne = (n) => {
    setOpen(false);
    if (!n.readAt) update({ type: 'read', id: n.id }, () => markRead([n.id]), 'Could not mark this notification read. Try again.');
    if (n.link && onOpen) onOpen(n.link);
  };
  const readAll = () => update({ type: 'all' }, markAllRead, 'Could not mark them read. Try again.');
  const snooze = (n) => update({ type: 'snooze', id: n.id }, () => snoozeNotice(n.id), 'Could not set the reminder. Try again.');

  return (
    /* base-ui places the panel on screen, closes it on Escape or a click elsewhere and returns the keyboard to the bell. */
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="ui-icon-btn relative" aria-label={badge ? `Notifications, ${badgeLabel}` : 'Notifications'}>
        <Icon size={Icon === Bell ? 16 : 20} />
        {badge ? (
          <span className="ui-bell-count">
            {badge > 99 ? '99+' : badge}
          </span>
        ) : null}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={16} positionMethod="fixed" style={{ zIndex: 'var(--z-platform-menu)' }}>
        <Popover.Popup className="ui-menu ui-bell-panel" style={{ outline: 'none' }} aria-label="Notifications">
          {onOpenWaiting ? (
            <button type="button" className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-sm ui-hover-sunken" onClick={() => { setOpen(false); onOpenWaiting(); }}>
              <span>{waitingN ? <><strong className="tabular-nums">{waitingN}</strong> {waitingN === 1 ? 'item needs' : 'items need'} your action</> : 'Nothing needs your action'}</span>
              <span className="ui-caption whitespace-nowrap">Open Inbox</span>
            </button>
          ) : null}
          <div className="flex items-center justify-between px-2 py-1">
            <Popover.Title className="ui-t-sec" render={<span />}>Notifications</Popover.Title>
            {unread ? (
              <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={readAll}>
                <Check size={14} aria-hidden="true" /> Mark all read
              </button>
            ) : null}
          </div>
          {failed && !items.length ? (
            <div className="flex items-center justify-between gap-2 px-2 py-3" role="status">
              <span className="ui-caption">Could not load your notifications.</span>
              <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={load}>Try again</button>
            </div>
          ) : items.length ? (
            <ul className="max-h-[60vh] overflow-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <div className="flex items-start gap-1">
                    <button type="button" className="ui-bell-item min-w-0 flex-1 rounded-lg px-2 py-2 text-left ui-hover-sunken" onClick={() => openOne(n)}>
                      {/* Which app the notice comes from, in that app's colour (owner's pick, 17 Nov 2026). Hidden in Books. */}
                      <span className="ui-bell-mark" aria-hidden="true" style={{ '--app-color': `var(--app-${kindApp(n.kind)})` }}>{KIND_MARK[kindApp(n.kind)]}</span>
                      <span className="ui-bell-text">
                        <span className={`block text-sm ${n.readAt ? '' : 'font-semibold'}`}>{n.readAt ? null : <span className="ui-bell-unread" aria-hidden="true" />}{n.title}</span>
                        {n.body ? <span className="block ui-caption">{n.body}</span> : null}
                        <span className="block ui-caption">{ago(n.createdAt)}</span>
                      </span>
                    </button>
                    {/* Round 55 (snooze A): "Remind me tomorrow" hides the notice until 9 AM tomorrow, when it comes back unread at the top. */}
                    <button type="button" className="ui-icon-btn mt-1" aria-label={`Remind me tomorrow: ${n.title}`} title="Remind me tomorrow at 9 AM" onClick={() => snooze(n)}>
                      <AlarmClock size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="ui-icon-btn mt-1" aria-label={`Stop showing ${kindLabel(n.kind).toLowerCase()}`} title={`Stop showing ${kindLabel(n.kind).toLowerCase()}`} onClick={() => toggleMute(n.kind, true)}>
                      <BellOff size={14} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ui-caption px-2 py-3">No notifications yet. Approvals, attendance machine alerts and bank detail changes will appear here.</p>
          )}
          {mutes.length ? (
            <div className="border-t px-2 pt-2 mt-1" style={{ borderColor: 'rgb(var(--border))' }}>
              <div className="ui-caption">Not shown to you:</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {mutes.map((k) => (
                  <button key={k} type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => toggleMute(k, false)} title="Show again">
                    {inBooks() ? `${kindLabel(k)} ✕` : <><span>{kindLabel(k)}</span><X size={14} aria-hidden="true" /></>}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
