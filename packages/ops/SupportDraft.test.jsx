import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from './api';
import { SupportDraft } from './SupportDraft';

const ticket = { id: 't2', updatedAt: '2026-12-27T16:11:00Z' };
const text = 'Which screen did you open?';
const click = label => fireEvent.click(screen.getByRole('button', { name: label }));
const preview = () => ({ runId: 'r7', topic: 'login', text, expiresAt: new Date(Date.now() + 7000).toISOString() });

async function start(value = preview()) {
  const call = vi.spyOn(api, 'opsSupportDraft').mockResolvedValueOnce(value);
  const use = vi.fn();
  const onActive = vi.fn();
  render(<SupportDraft ticket={ticket} onUse={use} onActive={onActive} />);
  await act(async () => click('Suggest reply'));
  return { use, onActive, call };
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('retires the actual remaining lifetime and returns focus without consuming another draft', async () => {
  vi.useFakeTimers();
  const { use, onActive, call } = await start();
  expect(screen.getByText(/IST/)).toBeVisible();
  screen.getByRole('button', { name: 'Use in reply' }).focus();
  act(() => vi.advanceTimersByTime(7000));
  expect(screen.queryByText(text)).toBeNull();
  expect(screen.queryByText('Discard')).toBeNull();
  expect(screen.getByText(/preview expired/i)).toHaveFocus();
  expect(onActive).toHaveBeenLastCalledWith(false);
  expect(call).toHaveBeenCalledTimes(1);
  expect(use).not.toHaveBeenCalled();
});

it('checks the deadline at the click even before the timer runs', async () => {
  vi.useFakeTimers();
  const { call } = await start();
  vi.setSystemTime(Date.now() + 7100);
  click('Use in reply');
  expect(call).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(text)).toBeNull();
});

it.each([null, 'not a date', '2020-01-01T00:00:00Z'])('never offers an unusable suggestion with deadline %s', async expiresAt => {
  const { onActive } = await start({ ...preview(), expiresAt });
  expect(screen.queryByText(text)).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
  expect(onActive).toHaveBeenLastCalledWith(false);
});

it('recovers a lost choice by checking the same run and never reissues the choice', async () => {
  const { call, use } = await start();
  call.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ decision: 'USED', text });
  await act(async () => click('Use in reply'));
  expect(use).not.toHaveBeenCalled();
  expect(screen.queryByText('Suggest reply')).toBeNull();
  expect(screen.getByRole('button', { name: 'Check and restore reply' })).toHaveFocus();
  await act(async () => click('Check and restore reply'));
  expect(call).toHaveBeenLastCalledWith(ticket.id, { reviewedAt: ticket.updatedAt, decision: 'CHECK', preview: text }, 'r7');
  expect(call).toHaveBeenCalledTimes(3);
  expect(use).toHaveBeenCalledWith(text);
});

it('lets staff decide again only after checking a pending preview, and never restores discarded text', async () => {
  const { call, use, onActive } = await start();
  call.mockRejectedValueOnce({ status: 504 }).mockResolvedValueOnce({ decision: 'PENDING' })
    .mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ decision: 'DISCARDED' });
  await act(async () => click('Use in reply'));
  await act(async () => click('Check and restore reply'));
  expect(screen.getByText(/still awaiting review/i)).toBeVisible();
  await act(async () => click('Discard'));
  await act(async () => click('Check draft status'));
  expect(screen.queryByText(text)).toBeNull();
  expect(onActive).toHaveBeenLastCalledWith(false);
  expect(use).not.toHaveBeenCalled();
});

it('rejects a late decision after expiry even if the response says used', async () => {
  vi.useFakeTimers();
  const { call, use } = await start();
  let resolve;
  call.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  click('Use in reply');
  act(() => vi.advanceTimersByTime(8000));
  await act(async () => resolve({ decision: 'USED', text }));
  expect(use).not.toHaveBeenCalled();
  expect(screen.queryByText(text)).toBeNull();
});

it('closes instead of offering recovery when a failed response arrives after the deadline', async () => {
  vi.useFakeTimers();
  const { call, use } = await start();
  call.mockImplementationOnce(async () => {
    vi.setSystemTime(Date.now() + 8000);
    throw new Error('lost');
  });
  await act(async () => click('Use in reply'));
  expect(screen.getByText(/preview expired/i)).toBeVisible();
  expect(screen.queryByText('Check and restore reply')).toBeNull();
  expect(use).not.toHaveBeenCalled();
});
