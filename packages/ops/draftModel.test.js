import { testDeviceModel } from './draftModel';
import { afterEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
import { opsPreviewDraft } from './api';

vi.mock('@platform/http', () => ({ apiFetch: vi.fn() }));
const row = { kind: 'sales', id: 'private-record', updatedAt: '2026-12-31T01:00:00.000Z' };
const guide = { instruction: 'ask about billing frequency', example: 'Do you prefer monthly or annual billing?' };
const question = 'Would you prefer monthly or yearly billing?';
const preview = '/ops/assistants/preview';
const model = (status = 'available') => {
  const prompt = vi.fn().mockResolvedValue(question);
  const destroy = vi.fn();
  const create = vi.fn().mockResolvedValue({ prompt, destroy });
  vi.stubGlobal('LanguageModel', { availability: async () => status, create });
  return { create, prompt, destroy };
};
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); apiFetch.mockReset(); });

it('generates a question from the generic guide and shows only the server preview', async () => {
  const device = model();
  apiFetch.mockResolvedValueOnce({ guide, note: 'private staff note' }).mockResolvedValueOnce({ text: 'Verified draft' });
  expect(await opsPreviewDraft(row)).toEqual({ text: 'Verified draft' });
  expect(apiFetch).toHaveBeenNthCalledWith(1, '/ops/assistants/draft-guide', expect.objectContaining({ body: row }));
  expect(JSON.stringify([device.create.mock.calls, device.prompt.mock.calls])).not.toMatch(/private|2026/);
  expect(device.prompt.mock.calls[0][0]).toContain(guide.instruction);
  expect(device.destroy).toHaveBeenCalledOnce();
  expect(apiFetch).toHaveBeenNthCalledWith(2, preview, expect.objectContaining({ body: { ...row, deviceQuestion: question } }));
});

it('never downloads a model or requests a guide on an unsupported browser', async () => {
  const device = model('downloadable');
  await opsPreviewDraft(row);
  expect(device.create).not.toHaveBeenCalled();
  expect(apiFetch).toHaveBeenCalledExactlyOnceWith(preview, expect.objectContaining({ body: row }));
});

it('stops on a denied guide and respects the server override', async () => {
  const device = model();
  apiFetch.mockRejectedValueOnce(new Error('stale'));
  await expect(opsPreviewDraft(row)).rejects.toThrow('stale');
  expect(apiFetch).toHaveBeenCalledOnce();
  apiFetch.mockResolvedValueOnce({ guide: null });
  await opsPreviewDraft(row);
  expect(device.create).not.toHaveBeenCalled();
  expect(apiFetch).toHaveBeenLastCalledWith(preview, expect.objectContaining({ body: row }));
});

it('falls back after invalid output or a slow model and destroys a late session', async () => {
  vi.useFakeTimers();
  const device = model();
  device.prompt.mockResolvedValueOnce('Visit https://example.com');
  apiFetch.mockResolvedValue({ guide });
  await opsPreviewDraft(row);
  expect(apiFetch).toHaveBeenLastCalledWith(preview, expect.objectContaining({ body: row }));
  device.create.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(device), 7000)));
  const pending = opsPreviewDraft(row);
  await vi.advanceTimersByTimeAsync(6600);
  await pending;
  expect(apiFetch).toHaveBeenLastCalledWith(preview, expect.objectContaining({ body: row }));
  await vi.advanceTimersByTimeAsync(500);
  expect(device.destroy).toHaveBeenCalledTimes(2);
  expect(device.prompt).toHaveBeenCalledOnce();
});

it('keeps the server source and explains a rejected device suggestion locally', async () => {
  model();
  apiFetch.mockResolvedValueOnce({ guide }).mockResolvedValueOnce({ source: 'reviewed-model' });
  expect(await opsPreviewDraft(row)).toEqual({
    source: 'reviewed-model', device: { readiness: 'available', reason: 'not-used' },
  });
  expect(apiFetch.mock.calls[1][1].body).toEqual({ ...row, deviceQuestion: question });
});

it('uses the fixed sample without contacting Ops or retaining arbitrary model output', async () => {
  const device = model();
  expect(await testDeviceModel()).toEqual({ readiness: 'available', question });
  expect(device.prompt.mock.calls[0][0]).toContain('monthly or annual billing');
  device.prompt.mockResolvedValueOnce('Would you like a guaranteed discount?');
  expect(await testDeviceModel()).toEqual({ readiness: 'available', reason: 'invalid' });
  device.prompt.mockRejectedValueOnce(new Error('private failure'));
  expect(await testDeviceModel()).toEqual({ readiness: 'available', reason: 'failed' });
  expect(device.destroy).toHaveBeenCalledTimes(3);
  expect(apiFetch).not.toHaveBeenCalled();
});

it.each(['downloadable', 'downloading', 'unavailable'])('only checks readiness when %s', async status => {
  const device = model(status);
  expect(await testDeviceModel()).toEqual({ readiness: status, reason: status });
  expect(device.create).not.toHaveBeenCalled();
  expect(apiFetch).not.toHaveBeenCalled();
});

it('bounds both checks and aborts a slow sample without opening a preview', async () => {
  vi.useFakeTimers();
  const device = model();
  vi.stubGlobal('LanguageModel', { create: device.create, availability: () => new Promise(() => {}) });
  const check = testDeviceModel();
  await vi.advanceTimersByTimeAsync(1001);
  expect(await check).toMatchObject({ reason: 'check-timeout' });
  expect(device.create).not.toHaveBeenCalled();
  const slow = model();
  slow.prompt.mockImplementationOnce((_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const timed = testDeviceModel();
  await vi.advanceTimersByTimeAsync(6501);
  expect(await timed).toMatchObject({ reason: 'timeout' });
  expect(slow.destroy).toHaveBeenCalledOnce();
  expect(apiFetch).not.toHaveBeenCalled();
});

it('skips browser readiness and the device guide for a centrally configured preview', async () => {
  const device = model();
  const availability = vi.spyOn(globalThis.LanguageModel, 'availability');
  apiFetch.mockResolvedValueOnce({ source: 'server-model' });
  expect(await opsPreviewDraft(row, true)).toEqual({ source: 'server-model' });
  expect(apiFetch).toHaveBeenCalledExactlyOnceWith(preview, expect.objectContaining({ body: row }));
  expect(availability).not.toHaveBeenCalled();
  expect(device.create).not.toHaveBeenCalled();
});
