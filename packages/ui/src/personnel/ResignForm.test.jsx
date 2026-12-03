// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { resignEmployee } from './api';
import { ResignForm } from './Employees';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal()),
  resignEmployee: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('blocks a departure until the visible dates and readback agree', async () => {
  const person = {
    id: 'qa-employee', name: 'QA Person', status: 'ON_NOTICE', dateOfJoining: '2025-12-01',
    dateOfLeaving: '2025-12-20', leavingType: 'RESIGNED', resignedOn: '2025-12-05',
  };
  const onDone = vi.fn();
  resignEmployee.mockResolvedValue({ employee: person });
  render(<ResignForm person={person} onClose={vi.fn()} onDone={onDone} />);

  const form = within(screen.getByRole('dialog', { name: 'QA Person is leaving' }));
  const lastDay = form.getByRole('textbox', { name: 'Last working day *' });
  const save = form.getByRole('button', { name: 'Record leaving' });
  fireEvent.change(lastDay, { target: { value: '30/11/2025' } });
  fireEvent.blur(lastDay);
  expect(form.getByText('On or after 1 Dec 2025.')).toBeTruthy();
  expect(form.queryByRole('region', { name: 'Before you record' })).toBeNull();
  expect(save.disabled).toBe(true);
  fireEvent.click(save);
  expect(resignEmployee).not.toHaveBeenCalled();

  fireEvent.change(lastDay, { target: { value: '01/12/2025' } });
  fireEvent.blur(lastDay);
  expect(save.disabled).toBe(true);
  expect(form.getByText('On or before 1 Dec 2025.')).toBeTruthy();

  const received = form.getByRole('textbox', { name: 'Resignation received on' });
  fireEvent.change(received, { target: { value: '01/12/2025' } });
  fireEvent.blur(received);
  expect(save.disabled).toBe(false);
  const readback = form.getByRole('region', { name: 'Before you record' });
  expect(readback.textContent).toMatch(/left on 1 Dec 2025/);
  expect(readback.textContent).toMatch(/Resignation received 1 Dec 2025/);
  fireEvent.click(save);
  await waitFor(() => expect(onDone).toHaveBeenCalledWith(person));
  expect(resignEmployee).toHaveBeenCalledWith(person.id, expect.objectContaining({
    lastDay: '2025-12-01', resignedOn: '2025-12-01',
  }));
});
