import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import SignUp from './SignUp';

const signUp = vi.hoisted(() => vi.fn());
vi.mock('./session', () => ({ useSession: () => ({ signUp }) }));

it('requires an explicit choice for a CA firm on the direct signup form', async () => {
  signUp.mockResolvedValue({ checkEmail: true });
  render(<SignUp />);
  expect(screen.getByRole('radio', { name: 'Regular company' })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: 'CA firm' }));
  for (const [id, value] of [['name', 'Owner'], ['email','owner@example.com'], ['password','Sample-test-2027']]) {
    fireEvent.change(document.getElementById('signup-' + id), { target: { value } });
  }
  fireEvent.submit(document.getElementById('signup-name').form);
  await waitFor(() => expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ accountType: 'CA_FIRM' })));
});
