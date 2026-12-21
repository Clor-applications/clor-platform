import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
import SetupHandover from './SetupHandover';

vi.mock('@platform/http', () => ({ apiFetch: vi.fn() }));
const response = {
  orgId: 'one', assignedTo: 'former', me: 'me', members: [{ id: 'former', name: 'Former owner' }, { id: 'new', name: 'Anita' }],
  steps: [{ step: 'invite', title: 'Invite your team', version: 2, blocked: true, linked: true },
    { step: 'company', title: 'Company details', version: 1 }],
};
const saved = vi.fn();
const button = name => screen.getByRole('button', { name });
function start() {
  render(<SetupHandover orgId="one" member={{ userId: 'former' }} busy={false} setBusy={vi.fn()} onSaved={saved} />);
  fireEvent.click(button('Review setup steps'));
}
async function review() {
  fireEvent.click(await screen.findByRole('checkbox', { name: /Invite your team/ }));
  fireEvent.click(button('Who will take over?'));
  fireEvent.click(await screen.findByText('Anita'));
  fireEvent.click(button('Review transfer (1)'));
}
beforeEach(() => {
  apiFetch.mockReset();
  saved.mockReset();
});

it('reviews only selected steps, allows edits and reports when an in-app notice was not confirmed', async () => {
  apiFetch.mockResolvedValueOnce(response).mockResolvedValueOnce({ saved: true, transferred: 1, notified: false });
  start();
  await review();
  expect(screen.getByText('Transfer to Anita?')).toBeVisible();
  expect(screen.queryByText('Company details')).toBeNull();
  expect(apiFetch).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Edit selection'));
  expect(screen.getByRole('checkbox', { name: /Blocked.*Support ticket/ })).toBeChecked();
  fireEvent.click(button('Review transfer (1)'));
  fireEvent.click(button('Confirm transfer'));
  await screen.findByRole('button', { name: 'Review setup steps' });
  expect(apiFetch).toHaveBeenLastCalledWith('/orgs/one/setup-work', expect.objectContaining({ method: 'POST',
    body: { action: 'transfer', fromId: 'former', ownerId: 'new', steps: [{ step: 'invite', version: 2 }] } }));
  expect(saved).toHaveBeenCalledWith(expect.stringContaining('Let them know directly'));
});

it('drops an outdated selection and refuses a response for another company or member', async () => {
  apiFetch.mockResolvedValueOnce(response).mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce({ ...response, orgId: 'two' }).mockResolvedValueOnce({ ...response, assignedTo: 'other' })
    .mockResolvedValueOnce(response);
  start();
  await review();
  fireEvent.click(button('Confirm transfer'));
  expect(await screen.findByRole('alert')).toHaveTextContent('No steps moved');
  for (let i = 0; i < 2; i++) {
    fireEvent.click(button('Reload assignments'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load');
    expect(screen.queryByText('Company details')).toBeNull();
  }
  fireEvent.click(button('Reload assignments'));
  expect(await screen.findByRole('checkbox', { name: /Invite/ })).not.toBeChecked();
  expect(saved).not.toHaveBeenCalled();
});

it.each([
  [{ readOnly: 'This company is scheduled to close.' }, /scheduled to close/],
  [{ steps: [] }, /No setup steps/],
  [{ members: [response.members[0]] }, /Another active account administrator/],
])('explains why a transfer is unavailable', async (patch, message) => {
  apiFetch.mockResolvedValueOnce({ ...response, ...patch });
  start();
  expect(await screen.findByRole('status')).toHaveTextContent(message);
  expect(screen.queryByRole('checkbox')).toBeNull();
});
