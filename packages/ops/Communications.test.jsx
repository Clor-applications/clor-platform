import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { confirmDialog } from '@ui/components/ui/notify';
import { AiWorkspace } from './AiWorkspace';
import { CallReplay } from './CallReplay';
import { Communications } from './Communications';
import { opsTranscribeCall, opsAccounts, opsSwitches, opsCalls, opsAccessCall, opsInbox, opsMessage, opsChannelStatus, opsSetSwitch } from './api';

vi.mock('./api', () => ({
  opsTranscribeCall: vi.fn(), opsAccounts: vi.fn(), opsSwitches: vi.fn(), opsCalls: vi.fn(), opsAccessCall: vi.fn(),
  opsChannelStatus: vi.fn(), opsInbox: vi.fn(), opsMessage: vi.fn(), opsSetSwitch: vi.fn(),
  opsDraftActivity: vi.fn().mockResolvedValue({ created: 0, used: 0, discarded: 0 }),
}));
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));
const at = '2026-12-01T15:30:00Z';
const click = name => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  opsSwitches.mockResolvedValue({ switches: [{ name: 'aiWorkspace', open: false }, { name: 'opsCopilots', open: true }] });
  opsCalls.mockResolvedValue([{ id: 'call', recordedAt: at, expiresAt: '2026-12-31T15:30:00Z' }]);
});

it('prioritises urgent tickets and opens the right account for a reviewed follow-up', async () => {
  const go = vi.fn();
  opsAccounts.mockResolvedValueOnce({ total: 1, pageSize: 8, accounts: [{ id: 'a', title: 'Test account', health: { level: 'risk', reasons: [
    { key: 'payment', level: 'risk', text: 'Overdue', action: 'Review payment' },
    { key: 'support', level: 'risk', text: 'Urgent ticket', action: 'Answer the urgent ticket' },
  ] } }] }).mockResolvedValueOnce({ total: 9, pageSize: 8, accounts: [
    { id: 'b', title: 'New trial', plan: 'trialing', companies: 0 },
    { id: 'c', title: 'Declined trial', trialDeclined: true },
  ] });
  render(<AiWorkspace me={{ role: 'SUPPORT' }} go={go} />);
  click('Customer success');
  expect(await screen.findByText('Answer the urgent ticket')).toBeVisible();
  click('Review account');
  expect(go).toHaveBeenCalledWith('customers', {}, 'a', 'requests');
  click('Record follow-up');
  expect(go).toHaveBeenCalledWith('customers', {}, 'a', 'notes');
  click('Stalled trials');
  expect(await screen.findByText('Company setup pending')).toBeVisible();
  expect(screen.queryByText('Declined trial')).toBeNull();
  expect(screen.getByText('Next')).toBeEnabled();
  fireEvent.change(screen.getByRole('combobox', { name: 'What did the customer report?' }), { target: { value: 'Duplicate records' } });
  expect(screen.getByText(/Pause the retry/)).toBeVisible();
});

it('respects paused assistants and hides support channels from sales', async () => {
  opsSwitches.mockResolvedValue({ switches: [{ name: 'aiWorkspace', open: false }, { name: 'opsCopilots', open: false }] });
  render(<AiWorkspace me={{ role: 'SALES' }} />);
  click('Customer success');
  expect(await screen.findByText(/An Ops owner can enable/)).toBeVisible();
  expect(screen.queryByText('Communications')).toBeNull();
  expect(opsAccounts).not.toHaveBeenCalled();
});

it('keeps WhatsApp disabled without credentials and lets an owner enable replay separately', async () => {
  opsChannelStatus.mockResolvedValue({ configured: false, calls: false, whatsapp: false });
  opsSetSwitch.mockResolvedValue({ switches: [] });
  const onSaved = vi.fn();
  render(<Communications owner onSaved={onSaved} />);
  expect(await screen.findByText('Enable WhatsApp')).toBeDisabled();
  expect(opsInbox).not.toHaveBeenCalled();
  click('Enable Calls Replay');
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(opsSetSwitch).toHaveBeenCalledWith('opsCalls', { open: true });
});

it('opens message text only on request and clears it after handling', async () => {
  opsChannelStatus.mockResolvedValue({ configured: true, calls: false, whatsapp: true });
  opsInbox.mockResolvedValueOnce([{ id: 'm', receivedAt: at, senderHint: '5555' }]).mockResolvedValue([]);
  opsMessage.mockResolvedValueOnce({ text: 'Support please' }).mockResolvedValue({ handled: true });
  render(<AiWorkspace me={{ role: 'SUPPORT' }} />);
  click('Communications');
  expect(await screen.findByText('Ending in 5555')).toBeVisible();
  expect(screen.queryByText('Pause WhatsApp')).toBeNull();
  expect(opsMessage).not.toHaveBeenCalled();
  click('Read message');
  expect(await screen.findByText('Support please')).toBeVisible();
  expect(opsMessage).toHaveBeenCalledWith('m', 'read');
  click('Mark handled');
  expect(await screen.findByText('No unhandled messages.')).toBeVisible();
  expect(opsMessage).toHaveBeenCalledWith('m', 'handle');
  expect(screen.queryByText('Support please')).toBeNull();
});

it('requires consent for upload and releases the player when closed', async () => {
  opsAccessCall.mockResolvedValue({ mime: 'audio/wav', audio: 'UklGRg==', reference: 'ok-1' });
  render(<CallReplay ticket={{ id: 't', calls: 'enabled' }} />);
  expect(opsCalls).not.toHaveBeenCalled();
  click('Calls Replay');
  expect(await screen.findByText('Replay')).toBeEnabled();
  expect(opsAccessCall).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Attach a consented recording'));
  expect(screen.getByText('Attach recording')).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I verified consent/));
  expect(screen.getByText('Attach recording')).toBeEnabled();
  click('Replay');
  expect(await screen.findByLabelText('Call recording')).toHaveAttribute('src', 'data:audio/wav;base64,UklGRg==');
  expect(opsAccessCall).toHaveBeenCalledWith('t', 'call', false);
  click('Close player');
  expect(screen.queryByLabelText('Call recording')).toBeNull();
});

it('allows deletion while replay and upload are paused', async () => {
  opsAccessCall.mockResolvedValue({ removed: true });
  render(<CallReplay ticket={{ id: 't', calls: 'paused' }} />);
  click(/Manage recordings/);
  expect(await screen.findByText('Remove recording')).toBeEnabled();
  expect(screen.queryByText('Replay')).toBeNull();
  expect(screen.queryByText('Attach recording')).toBeNull();
  click('Remove recording');
  await waitFor(() => expect(opsAccessCall).toHaveBeenCalledWith('t', 'call', true));
});

it('reviews a sender-bound WhatsApp reply, allows cancellation and shows provider acceptance separately', async () => {
  opsChannelStatus.mockResolvedValue({ configured: true, calls: false, whatsapp: true, replies: true, repliesConfigured: true });
  opsInbox.mockResolvedValue([{ id: 'm', receivedAt: at, senderHint: '2020' }]);
  opsMessage.mockResolvedValueOnce({ text: 'Help please', replyUntil: new Date(Date.now() + 60000).toISOString() })
    .mockResolvedValueOnce({ replyStatus: 'ACCEPTED' });
  render(<Communications owner={false} />);
  fireEvent.click(await screen.findByText('Read message'));
  const draft = await screen.findByLabelText(/Reply to sender ending in 2020/);
  expect(screen.getByText('Review reply')).toBeDisabled();
  fireEvent.change(draft, { target: { value: ' Which step? ' } });
  confirmDialog.mockResolvedValueOnce(false);
  click('Review reply');
  await waitFor(() => expect(screen.getByText('Review reply')).toBeEnabled());
  expect(opsMessage).toHaveBeenCalledTimes(1);
  expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ message: 'Which step?' }));
  click('Review reply');
  expect(await screen.findByText(/Delivery is unverified/)).toBeVisible();
  expect(opsMessage).toHaveBeenCalledWith('m', 'reply', { text: 'Which step?', confirmed: true });
  expect(screen.queryByText('Review reply')).toBeNull();
});

it('requires separate transcription consent and fresh review after edits, and clears the draft on file change', async () => {
  opsTranscribeCall.mockResolvedValue({ transcript: 'A sample call' });
  render(<CallReplay ticket={{ id: 't', calls: 'enabled', transcription: true }} />);
  click('Calls Replay');
  fireEvent.click(await screen.findByText('Attach a consented recording'));
  const file = screen.getByLabelText(/WAV, MP3/);
  const selectFile = () => fireEvent.change(file, { target: { files: [new File(['test'], 'sample.wav', { type: 'audio/wav' })] } });
  selectFile();
  fireEvent.change(screen.getByLabelText('Consent reference'), { target: { value: 'verified-1' } });
  fireEvent.click(screen.getByLabelText(/I verified consent to record/));
  expect(screen.getByText('Generate transcript')).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/consent for local transcription/));
  click('Generate transcript');
  const draft = await screen.findByDisplayValue('A sample call');
  expect(opsTranscribeCall).toHaveBeenCalledWith('t', { audio: 'dGVzdA==', consent: true, transcriptionConsent: true, reference: 'verified-1' });
  expect(screen.getByText('Attach recording')).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I checked the transcript/));
  expect(screen.getByText('Attach recording')).toBeEnabled();
  fireEvent.change(draft, { target: { value: 'Revised' } });
  expect(screen.getByText('Attach recording')).toBeDisabled();
  selectFile();
  expect(screen.getByLabelText(/Redacted transcript/)).toHaveValue('');
  expect(screen.getByLabelText(/consent for local transcription/)).not.toBeChecked();
});

it('checks signed intake without discarding a reply in progress or sending a test', async () => {
  const channel = { configured: true, whatsapp: true, replies: true, repliesConfigured: true };
  opsChannelStatus.mockResolvedValueOnce(channel).mockResolvedValueOnce({ ...channel, lastInboundAt: at });
  opsInbox.mockResolvedValue([{ id: 'm', receivedAt: at, senderHint: '2020' }]);
  opsMessage.mockResolvedValueOnce({ text: 'Help please', replyUntil: new Date(Date.now() + 60000).toISOString() });
  render(<Communications owner={false} />);
  expect(await screen.findByText(/No new signed text/)).toBeVisible();
  fireEvent.click(await screen.findByText('Read message'));
  const editor = await screen.findByLabelText(/Reply to sender ending in 2020/);
  fireEvent.change(editor, { target: { value: 'Unsaved reply' } });
  click('Check intake');
  expect(await screen.findByText(/Last signed text received/)).toBeVisible();
  expect(editor).toHaveValue('Unsaved reply');
  expect(opsMessage).toHaveBeenCalledExactlyOnceWith('m', 'read');
  expect(opsInbox).toHaveBeenCalledOnce();
});
