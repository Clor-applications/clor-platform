import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ClientSetup from './ClientSetup';
import { opsClientSetup } from './api';

vi.mock('./api', () => ({ opsClientSetup: vi.fn() }));
const first = { code: '4831920657', name: 'Maple North' };
const second = { code: '1112223334', name: 'Maple South' };
const current = { accountId: 'private-id', status: 'active', apps: ['accounting'], companies: [first] };
const writeText = vi.fn();
const prepare = () => {
  render(<ClientSetup requestId="lead" account={{ id: current.accountId, name: 'Maple Group' }} />);
  fireEvent.click(screen.getByText('Prepare setup instructions'));
};
const copy = async () => fireEvent.click(await screen.findByText('Copy setup instructions'));
beforeEach(() => {
  vi.stubGlobal('navigator', { clipboard: { writeText: writeText.mockReset() } });
  opsClientSetup.mockReset().mockResolvedValue(current);
});
afterEach(() => vi.unstubAllGlobals());

it('requires an explicit company choice and rechecks before copying an unsigned link', async () => {
  opsClientSetup.mockResolvedValue({ ...current, status: 'trialing', companies: [first, second] });
  prepare();
  expect(screen.getByText('Checking access…')).toBeDisabled();
  await screen.findByText('Current trial · Books');
  expect(screen.queryByText('Copy setup instructions')).toBeNull();
  fireEvent.change(screen.getByLabelText('Company'), { target: { value: second.code } });
  expect(writeText).not.toHaveBeenCalled();
  await copy();
  await screen.findByText(/Instructions copied/);
  expect(opsClientSetup).toHaveBeenCalledTimes(2);
  expect(opsClientSetup).toHaveBeenLastCalledWith('lead');
  const message = writeText.mock.calls[0][0];
  expect(message).toContain('/o/1112223334/?app=admin&open=home&s.setup=1112223334');
  expect(message).not.toMatch(/Maple|private-id|4831920657/);
});

it('requires a fresh review when the subscription changes', async () => {
  opsClientSetup.mockResolvedValueOnce(current).mockResolvedValue({ ...current, apps: ['people'] });
  prepare();
  await copy();
  await screen.findByText(/Setup details changed/);
  expect(screen.queryByText('Copy setup instructions')).toBeNull();
  expect(writeText).not.toHaveBeenCalled();
});

it.each([{ ...current, accountId: 'changed' }, { ...current, companies: [] }, { ...current, apps: [] }])(
  'removes stale instructions if the company or account is unavailable', async data => {
    opsClientSetup.mockResolvedValueOnce(current).mockResolvedValue(data);
    prepare();
    await copy();
    await screen.findByRole('alert');
    expect(screen.queryByText(/Company setup for/)).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });

it('lets staff recover from an access check failure and copy manually if needed', async () => {
  opsClientSetup.mockRejectedValueOnce(new Error('Check account access and try again.'));
  writeText.mockRejectedValueOnce(new Error('denied'));
  prepare();
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('Prepare setup instructions'));
  await copy();
  await screen.findByText(/copy them manually/);
  expect(screen.getByText(/Company setup for Books/)).toBeInTheDocument();
});
