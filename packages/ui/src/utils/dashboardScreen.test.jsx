import React, { StrictMode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { dashboardScreen } from './dashboardScreen';

it('shares only the download and mounts with the latest company after a switch', async () => {
  let finish;
  const load = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const Home = dashboardScreen(load);
  const view = render(<StrictMode><Home company="First" /></StrictMode>);
  expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  view.rerender(<Home company="Second" />);
  await act(async () => { finish({ default: ({ company }) => <h1>{company}</h1> }); });
  expect(screen.getByRole('heading')).toHaveTextContent('Second');
  expect(load).toHaveBeenCalledTimes(1);
});

it('can download a dashboard without starting its data reads', async () => {
  const page = vi.fn(() => <h1>Dashboard</h1>);
  const load = vi.fn(async () => ({ default: page }));
  const Home = dashboardScreen(load);
  await Promise.all([Home.preload(), Home.preload()]);
  expect(page).not.toHaveBeenCalled();
  render(<Home />);
  expect(screen.getByRole('heading')).toHaveTextContent('Dashboard');
  expect(load).toHaveBeenCalledTimes(1);
});

it('retries a failed background download when opening the page', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValue({ default: () => <h1>Recovered</h1> });
  const Home = dashboardScreen(load);
  await Home.preload();
  render(<Home />);
  expect(await screen.findByRole('heading')).toHaveTextContent('Recovered');
  expect(load).toHaveBeenCalledTimes(2);
});
