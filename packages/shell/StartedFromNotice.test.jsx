import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const startCall = vi.fn();
vi.mock('@platform/auth', () => ({ companyStart: (...a) => startCall(...a) }));

import StartedFromNotice from './StartedFromNotice';

beforeEach(() => {
  localStorage.clear();
  startCall.mockReset();
});

/* R10: the new company says where it started from, once, until closed. */
describe('started-from line', () => {
  it('names the sample and what was copied, and stays closed once closed', async () => {
    startCall.mockResolvedValue({ start: { source: 'sample', copied: [{ key: 'leave', label: 'Leave policies' }, { key: 'roles', label: 'Roles' }] } });
    const { unmount } = render(<StartedFromNotice orgId="o1" />);
    expect(await screen.findByText("Started from the sample company's setup: Leave policies, Roles.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close this line' }));
    expect(screen.queryByRole('status')).toBeNull();
    unmount();
    startCall.mockClear();
    render(<StartedFromNotice orgId="o1" />);
    expect(startCall).not.toHaveBeenCalled();
  });

  it('shows nothing for a company not started from a setup', async () => {
    startCall.mockResolvedValue({ start: null });
    render(<StartedFromNotice orgId="o2" />);
    await Promise.resolve();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
