import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/*
 * Client-approved engagements (plan U6, U7): the client sees every CA firm in
 * one list with tags only where something needs a look, and approves a
 * request in one tap; the firm sends a request and renews in the last week.
 */
const api = {
  listEngagements: vi.fn(),
  approveEngagement: vi.fn(),
  declineEngagement: vi.fn(),
  endEngagement: vi.fn(),
  removeEngagementPerson: vi.fn(),
  decideEngagementChange: vi.fn(),
  listFirmEngagements: vi.fn(),
  requestEngagement: vi.fn(),
  changeEngagementTeam: vi.fn(),
  renewEngagement: vi.fn(),
};
vi.mock('@platform/admin/engagements', () => api);
vi.mock('@platform/admin/account', () => ({ accountPeople: vi.fn().mockResolvedValue({ reach: 'account', people: [{ userId: 'u1', name: 'Ravi Menon' }, { userId: 'u2', name: 'Priya Rao' }] }) }));

const { default: Engagements } = await import('./Engagements');
const { default: FirmEngagements } = await import('./FirmEngagements');
const { tagFor, summaryLines } = await import('./engagementsModel');

const DAY = 86_400_000;
const eng = (over) => ({
  id: 'e1', status: 'ACTIVE', apps: ['accounting'], periodFrom: null, periodTo: null, endsAt: new Date(Date.now() + 60 * DAY).toISOString(), note: null,
  approvedAt: null, endedAt: null, endReason: null, createdAt: '2026-12-01T00:00:00Z', summary: null,
  people: [{ id: 'u1', name: 'Ravi Menon' }], documents: [], pendingChanges: [], firm: { name: 'Menon & Co' }, client: { name: 'Kave Traders' }, ...over,
});

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('the tags', () => {
  it('only rows that need a look get one', () => {
    expect(tagFor(eng())).toBeNull();
    expect(tagFor(eng({ status: 'REQUESTED' }))?.label).toBe('Waiting');
    expect(tagFor(eng({ endsAt: new Date(Date.now() + 3 * DAY).toISOString() }))?.label).toBe('Ending soon');
    expect(tagFor(eng({ pendingChanges: [{ id: 'c1' }] }))?.label).toBe('Change asked');
    expect(tagFor(eng({ status: 'ENDED' }))?.label).toBe('Ended');
  });

  it('the summary reads as lines, naming apps with no recorded changes', () => {
    expect(summaryLines({ apps: { accounting: { added: 3, edited: 1, deleted: 0, other: 0 } }, quiet: ['payroll'], total: 4 })).toEqual(['Books: 3 added, 1 edited', 'No changes recorded in Payroll']);
  });
});

describe('the client screen', () => {
  it('lists the waiting request first and approves it in one tap', async () => {
    api.listEngagements.mockResolvedValue({ engagements: [eng({ id: 'e2', firm: { name: 'Old Firm' } }), eng({ status: 'REQUESTED', createdAt: '2026-11-01T00:00:00Z', documents: [{ id: 'd1', name: 'Bank statement', uploaded: false }] })] });
    api.approveEngagement.mockResolvedValue({ ok: true });
    render(<Engagements />);
    const table = await screen.findByRole('table', { name: 'Engagements' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Menon & Co')).toBeTruthy();
    expect(within(rows[0]).getByText('Waiting')).toBeTruthy();
    expect(within(rows[1]).queryByText('Waiting')).toBeNull();

    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Menon & Co' }));
    expect(await screen.findByText('Bank statement')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.approveEngagement).toHaveBeenCalledWith('e1'));
    expect(api.listEngagements).toHaveBeenCalledTimes(2);
  });

  it('says what to expect when no firm works here', async () => {
    api.listEngagements.mockResolvedValue({ engagements: [] });
    render(<Engagements />);
    expect(await screen.findByText(/No CA firm works in this company yet/)).toBeTruthy();
  });
});

describe('the firm screen', () => {
  it('sends a request with the people, apps and documents chosen', async () => {
    api.listFirmEngagements.mockResolvedValue({ engagements: [], apps: ['accounting', 'payroll', 'people', 'attendance'] });
    api.requestEngagement.mockResolvedValue({ id: 'e9' });
    render(<FirmEngagements />);
    fireEvent.click(await screen.findByRole('button', { name: /New request/ }));
    fireEvent.change(screen.getByLabelText(/Client owner's email/), { target: { value: 'owner@kave.example' } });
    fireEvent.click(await screen.findByLabelText('Ravi Menon'));
    fireEvent.change(screen.getByLabelText(/Documents you need/), { target: { value: 'Bank statement\n\nSales register' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(api.requestEngagement).toHaveBeenCalled());
    expect(api.requestEngagement.mock.calls[0][0]).toMatchObject({ ownerEmail: 'owner@kave.example', userIds: ['u1'], apps: ['accounting'], documents: ['Bank statement', 'Sales register'] });
  });

  it('offers Renew only in the last week or after the end', async () => {
    api.listFirmEngagements.mockResolvedValue({ engagements: [eng({ id: 'a' }), eng({ id: 'b', client: { name: 'Soon Ltd' }, endsAt: new Date(Date.now() + 2 * DAY).toISOString() })] });
    render(<FirmEngagements />);
    const table = await screen.findByRole('table', { name: 'Client work' });
    const rows = within(table).getAllByRole('row').slice(1);
    const soon = rows.find((r) => within(r).queryByText('Soon Ltd'));
    const later = rows.find((r) => within(r).queryByText('Kave Traders'));
    expect(within(soon).getByRole('button', { name: 'Renew' })).toBeTruthy();
    expect(within(later).queryByRole('button', { name: 'Renew' })).toBeNull();
  });
});
