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
