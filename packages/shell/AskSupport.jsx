import React, { useState } from "react";
import { Send } from "@ui/components/ui/lineIcons";

import Modal from "@ui/components/ui/Modal";
import { confirmDialog, notify } from "@ui/components/ui/notify";
import { closeTicketPrompt, useTicketSend } from "@ui/components/ui/useTicketSend";
import { openTicket } from "@platform/admin/account";
import { appFromHost } from "../platform/appHosts";

/*
 * Round 38 picks, from the Help menu every app shares (never Books):
 * - "Chatting with CLOR support" (B): Help opens a ticket form, so the
 *   question is tracked; the answer comes by email and the ticket is followed
 *   in Workspace → Help and support.
 * - "CLOR service status" (A): one place to check, clor.in/status.
 */

export const STATUS_URL = "https://clor.in/status";

/* The ticket's app, from the address: Workspace for the front door. */
const TICKET_APP = {
  people: "people",
  attendance: "attendance",
  payroll: "payroll",
  admin: "workspace",
};
export const ticketAppHere = (hostname) =>
  TICKET_APP[appFromHost(hostname)] || null;

export const ticketReady = (subject, body) =>
  subject.trim().length >= 4 && body.trim().length >= 10;

export default function AskSupport({ onClose }) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const delivery = useTicketSend();
  const ready = ticketReady(subject, body);
  const dirty = Boolean(subject || body || urgent);
  const cancel = async () => {
    if (busy) return;
    if (!dirty || await confirmDialog(delivery.retry ? closeTicketPrompt : { title: 'Discard your changes?', message: 'What you entered here has not been saved.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', stayFirst: true })) onClose();
  };

  const send = async (e) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const ticket = await delivery.send({
        subject: subject.trim(),
        body: body.trim(),
        category: "QUESTION",
        app: ticketAppHere(),
        requestId: null,
        urgent,
      }, openTicket);
      notify.success(
        "Ticket " + (ticket.code || "saved") + ". Follow the conversation in Admin Centre → Support.",
      );
      onClose();
    } catch (err) {
      setError(err?.message || "Could not send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Ask CLOR support"
      onClose={onClose}
      maxWidthClass="max-w-lg"
      dirty={dirty}
      discardPrompt={delivery.retry ? closeTicketPrompt : undefined}
      busy={busy}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="ui-btn ui-btn-secondary"
            onClick={cancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="ask-support"
            className="ui-btn ui-btn-primary"
            disabled={!ready || busy}
          >
            <Send size={16} aria-hidden="true" />{" "}
            {busy ? "Sending…" : delivery.retry ? "Retry same ticket" : "Send to CLOR support"}
          </button>
        </div>
      }
    >
      <form id="ask-support" aria-label="Ticket details" tabIndex={delivery.retry ? 0 : undefined} className="grid gap-4" onSubmit={send}>
        <p className="ui-caption">
          CLOR support answers by email, usually within one working day.
        </p>
        {error ? (
          <p role="alert" className="ui-text-neg text-sm">
            {error}
          </p>
        ) : null}
        <label className="grid gap-1">
          <span>Subject</span>
          <input
            className="ui-input"
            disabled={busy || Boolean(delivery.retry)}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={160}
            placeholder="PF settings will not save"
            required
          />
        </label>
        <label className="grid gap-1">
          <span>What happened</span>
          <textarea
            className="ui-input"
            rows={5}
            disabled={busy || Boolean(delivery.retry)}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={8000}
            placeholder="What you did, what you expected, and what you saw instead."
            required
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="ui-checkbox"
            disabled={busy || Boolean(delivery.retry)}
            checked={urgent}
            onChange={(e) => setUrgent(e.target.checked)}
          />
          <span>Urgent: work has stopped</span>
        </label>
      </form>
    </Modal>
  );
}
