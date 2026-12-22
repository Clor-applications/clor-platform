import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ClientSetup from './ClientSetup';
import { opsClientSetup } from './api';

vi.mock('./api', () => ({ opsClientSetup: vi.fn() }));
const first = { code: '4831920657', name: 'Maple North', apps: ['accounting'] };
const second = { code: '1112223334', name: 'Maple South', apps: ['accounting'] };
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
  opsClientSetup.mockResolvedValueOnce(current).mockResolvedValue({ ...current, apps: ['people'], companies: [{ ...first, apps: ['people'] }] });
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

it('copies only enabled apps and does not add Attendance when only People is enabled', async () => {
  opsClientSetup.mockResolvedValue({ ...current, apps: ['accounting', 'attendance', 'people'], companies: [{ ...first, apps: ['people'] }] });
  prepare();
  expect(await screen.findByText('Books, Attendance')).toBeVisible();
  await copy();
  await screen.findByText(/Instructions copied/);
  expect(writeText.mock.calls[0][0]).toContain('Company setup for People');
  expect(writeText.mock.calls[0][0]).not.toMatch(/Books|Attendance/);
});

it('stops copying after a company switch changes within the same plan', async () => {
  const plan = { ...current, apps: ['accounting', 'payroll'] };
  opsClientSetup.mockResolvedValueOnce(plan).mockResolvedValue({ ...plan, companies: [{ ...first, apps: plan.apps }] });
  prepare();
  await copy();
  await screen.findByText(/Setup details changed/);
  expect(writeText).not.toHaveBeenCalled();
  expect(screen.queryByText(/Company setup for/)).toBeNull();
});

it('distinguishes no enabled apps from an unavailable company check', async () => {
  opsClientSetup.mockResolvedValueOnce({ ...current, companies: [{ ...first, apps: [] }] })
    .mockResolvedValue({ ...current, companies: [{ ...first, apps: undefined }] });
  prepare();
  await screen.findByText(/which apps are enabled/);
  await copy();
  expect(await screen.findByRole('alert')).toHaveTextContent('No setup link is available');
  expect(writeText).not.toHaveBeenCalled();
});
