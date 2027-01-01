import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';
import ConnectionNotice from './ConnectionNotice';
import PageRecovery from './PageRecovery';
import { usePageTransition } from './usePageTransition';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const Broken = ({ error }) => { throw error; };

it('shows only the current request ID and retries the failed screen without reloading', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = Object.assign(new Error('sensitive SQL detail'), { status: 503, requestId: 'req_12345678' });
  const { rerender } = render(<ErrorBoundary><Broken error={error} /></ErrorBoundary>);
  expect(screen.getByText('Error 503')).toBeInTheDocument();
  expect(screen.getByText('req_12345678')).toBeInTheDocument();
  expect(screen.getByRole('alert')).not.toHaveTextContent('sensitive');
  expect(screen.getByRole('link', { name: 'Return home' })).toHaveAttribute('href', '/');
  rerender(<ErrorBoundary><p>Recovered</p></ErrorBoundary>);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText('Recovered')).toBeInTheDocument();
});

it('restores the unmounted router when Back changes the history entry', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { rerender } = render(<ErrorBoundary><Broken error={new Error('bad page')} /></ErrorBoundary>);
  rerender(<ErrorBoundary><p>Previous page</p></ErrorBoundary>);
  expect(screen.getByRole('alert')).toBeInTheDocument();
  fireEvent(window, new Event('popstate'));
  expect(screen.getByText('Previous page')).toBeInTheDocument();
});

it('clears a screen failure on navigation and hides invalid references', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { rerender } = render(<ErrorBoundary embedded resetKey="a"><Broken error={{ network: true, requestId: 'secret detail' }} /></ErrorBoundary>);
  expect(screen.getByRole('heading')).toHaveTextContent('Couldn’t connect');
  expect(screen.queryByText(/Request ID/)).toBeNull();
  rerender(<ErrorBoundary embedded resetKey="b"><p>Inbox</p></ErrorBoundary>);
  expect(screen.getByText('Inbox')).toBeInTheDocument();
});

it.each([403, 404])('offers a way back and home instead of retrying %i', (status) => {
  const run = vi.fn();
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  vi.spyOn(window.history, 'length', 'get').mockReturnValue(2);
  render(<PageRecovery error={{ status }} action={{ label: 'Go to People', run }} onRetry={vi.fn()} />);
  expect(screen.getByText('Error ' + status)).toBeInTheDocument();
  expect(screen.queryByText('Try again')).toBeNull();
  fireEvent.click(screen.getByText('Go back'));
  expect(back).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Go to People'));
  expect(run).toHaveBeenCalledOnce();
});

it('keeps input through connection changes and never retries automatically', () => {
  vi.useFakeTimers();
  const retry = vi.fn();
  render(<><ConnectionNotice /><input aria-label="Draft" /><PageRecovery error={{ network: true }} onRetry={retry} /></>);
  fireEvent.change(screen.getByLabelText('Draft'), { target: { value: 'Unsent' } });
  fireEvent(window, new Event('offline'));
  expect(screen.getByRole('status')).toHaveTextContent('offline');
  expect(screen.getByText('Try again')).toBeDisabled();
  fireEvent(window, new Event('online'));
  expect(screen.getByRole('status')).toHaveTextContent('Back online');
  expect(screen.getByText('Try again')).toBeEnabled();
  act(() => vi.advanceTimersByTime(3000));
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  expect(screen.getByLabelText('Draft')).toHaveValue('Unsent');
  expect(retry).not.toHaveBeenCalled();
});

function Page({ route }) {
  const ref = usePageTransition(route);
  return <main ref={ref}><input aria-label="Filter" /></main>;
}

it('fades only on navigation and respects reduced motion without remounting', () => {
  const motion = vi.fn().mockReturnValue({ matches: true });
  vi.stubGlobal('matchMedia', motion);
  const { rerender } = render(<Page route="one" />);
  const animate = vi.fn();
  screen.getByRole('main').animate = animate;
  const input = screen.getByLabelText('Filter');
  rerender(<Page route="one" />);
  expect(animate).not.toHaveBeenCalled();
  rerender(<Page route="two" />);
  expect(animate).toHaveBeenCalledOnce();
  motion.mockReturnValue({ matches: false });
  rerender(<Page route="three" />);
  expect(animate).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('Filter')).toBe(input);
});
