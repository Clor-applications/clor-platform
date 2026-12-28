import React from 'react';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from './api';
import App from './App';
import OperatorGuide from './OperatorGuide';
import CloudIncidents from './CloudIncidents';
import Enrol from './Enrol';
import FirstShift from './FirstShift';
import IncidentBrief from './IncidentBrief';
import { GuardProvider, useLoad } from './kit';
import { useNotifications } from './Notifications';
import { guides, roleNotes } from './operatorGuides';
import { clientQuestions, clientHelpHref } from './clientQuestions';
import { suggestedGuides, knowledgeArticles } from './knowledgeArticles';
import { operatorQuestions } from './operatorQuestions';
import { nextCheck, shiftAdvice } from './operatorStatus';

const overview = { data: {
  rows: ['api', 'security', 'backup', 'tests'].map(key => ({ key, tone: 'ok', checkedAt: 1000 })),
  failedPulls: [],
} };
const feed = { data: { connected: true, reachable: true, alarms: [{ state: 'OK' }], incidents: [] } };
const releases = { data: { reachable: true, next: 'NOTHING', runs: [], waiting: { since: 'rel-abc', complete: true, empty: true, pulls: [] } } };

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

it('explains the difference between quick checks and a release decision', () => {
  const check = { key: 'tests', checkedAt: 1000, tone: 'warn', state: 'Quick checks only' };
  const rows = overview.data.rows.map(row => row.key === 'tests' ? check : row);
  const advice = shiftAdvice({ data: { ...overview.data, rows } }, feed, releases);
  expect(advice.detail).toContain('full tests for this version');
  expect(nextCheck({ ...check, state: 'Full tests stopped' })).toContain('why the run stopped');
  expect(nextCheck({ ...check, tone: 'ok' })).toContain('owner');
  expect(nextCheck({ ...check, key: 'security', state: 'Not confirmed' })).toContain('security result');
});

it('keeps a general backup check separate from the release copy and explains who can act', () => {
  expect(suggestedGuides('backup overdue')).toEqual(['backup-check']);
  expect(nextCheck({ key: 'backup', checkedAt: 1234, tone: 'ok' })).toContain('exact version');
  expect(nextCheck({ key: 'backup', tone: 'none' })).toContain('Check again');
  const rows = [{ key: 'backup', name: 'Database backup', checkedAt: 1234, tone: 'bad' }];
  const advice = shiftAdvice({ data: { rows } }, feed, releases);
  expect(advice.href).toBe('/overview');
  expect(advice.detail).toContain('pause the release');
  expect(advice.detail).toContain('Do not restore data yourself');
});

it.each(['VIEWER', 'ENGINEER', 'OWNER'])('offers help for exactly the screens available to a %s', async role => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(api, 'me').mockResolvedValue({ id: 'member', name: 'Operator', role, authenticator: true, needsCode: false });
  vi.spyOn(api, 'notifications').mockResolvedValue({ events: [] });
  vi.spyOn(api, 'overview').mockResolvedValue(overview.data);
  vi.spyOn(api, 'incidents').mockResolvedValue(feed.data);
  vi.spyOn(api, 'releases').mockResolvedValue(releases.data);
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByText('How to use this page'));
  const guide = within(screen.getByText('How to use this page').closest('details'));
  expect(guide.getByText(roleNotes[role])).not.toBeVisible();
  await user.click(guide.getByText(/About your .* role/));
  expect(guide.getByText(roleNotes[role])).toBeVisible();
  const paths = Object.keys(guides).filter(path => path !== '/' && (role === 'OWNER' || path !== '/members'));
  const directory = within(guide.getByRole('group', { name: 'Guide pages and definitions' }));
  expect(directory.getAllByRole('link').map(a => a.getAttribute('href')).sort()).toEqual(paths.sort());
  const allowedLinks = [...paths, '/monitoring?focus=ticket', '/releases?focus=publication', ...clientQuestions.map(clientHelpHref)];
  for (const link of guide.getAllByRole('link')) expect(allowedLinks).toContain(link.getAttribute('href'));
  for (const path of paths) {
    const { access, impact } = guides[path];
    expect(typeof access === 'string' ? access : access[role]).toBeTruthy();
    expect(impact).toBeTruthy();
    expect(guides[path].steps).toHaveLength(3);
    expect(guides[path].verify).toBeTruthy();
    expect(guides[path].help).toBeTruthy();
  }
  const input = guide.getByRole('searchbox');
  await user.type(input, 'is it live?');
  expect(guide.getByRole('link', { name: 'Open Releases' })).toHaveAttribute('href', '/releases?focus=publication');
  await user.clear(input);
  await user.type(input, 'money deducted twice');
  expect(guide.getByText(/Do not ask them to pay again/)).toBeVisible();
  expect(guide.getByRole('link', { name: 'Open Monitoring & fixes' })).toHaveAttribute('href', '/monitoring');
  await user.clear(input);
  await user.type(input, 'request id');
  expect(guide.getByText('Request ID')).toBeVisible();
  expect(guide.getByRole('link')).toHaveAttribute('href', '/monitoring');
  await user.clear(input);
  await user.type(input, 'T-9499');
  expect(guide.getByRole('link', { name: 'Find by ticket' })).toHaveAttribute('href', '/monitoring?focus=ticket');
  await user.clear(input);
  await user.type(input, 'unmatchedword');
  expect(guide.getByRole('status')).toHaveTextContent('No matches');
  await user.clear(input);
  await user.click(guide.getByText(guides['/notifications'].goal));
  expect(window.location.pathname).toBe('/notifications');
  expect(screen.getByRole('main')).toHaveFocus();
  expect(screen.getByText('How to use this page').closest('details').open).toBe(false);
});

it('helps with a slow update without displacing an urgent customer report', () => {
  const screens = Object.keys(guides).map(path => ({ path }));
  for (const query of ['slow after the update', 'app slower after release', 'failures since the latest deployment']) {
    expect(operatorQuestions(query, screens)).toMatchObject([{ path: '/release-health' }]);
  }
  expect(operatorQuestions('charged twice after update', screens)[0].id).toBe('client-payment');
  expect(operatorQuestions('another company errors since release', screens)[0].id).toBe('client-privacy');
});

it.each([
  ["a client can't log in", '/control'], ['screen is blank', '/control'],
  ['money deducted twice', '/monitoring'], ['invoice won’t save', '/monitoring'],
  ['attendance punches missing', '/integrations'], ['lost my phone', '/sign-in'],
  ['button is disabled', '/sign-in'], ['why is it in draft?', '/pulls'],
  ['workflow dispatch failed', '/releases'], ['workflow could not be run', '/releases'],
  ['did the release request go through?', '/releases'], ['rollback failed', '/releases'],
  ['backup overdue', '/overview'], ['snapshot failed', '/overview'], ['recovery point', '/overview'],
  ['why staging?', '/releases'], ['how to approve it', '/releases'],
  ['release health', '/release-health'], ['errors since release', '/release-health'],
  ['is it live?', '/releases'], ['can I say it is fixed?', '/monitoring'],
])('answers “%s” only with an available screen', (query, path) => {
  const screens = Object.keys(guides).map(path => ({ path }));
  const answers = operatorQuestions(query, screens);
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatchObject({ path, first: expect.any(String), contact: expect.any(String), verify: expect.any(String) });
  expect(operatorQuestions(query, screens.filter(s => s.path !== path))).toEqual([]);
});

it.each([
  ['client setup link expired', 'client-company-start', 'emailLog'],
  ['start a client email stopped', 'client-company-start', 'emailLog'],
  ['wrong company on client setup link', 'client-privacy', 'tickets'],
  ['company setup step blocked', 'client-setup-step', 'tickets'],
  ['missing setup assignment notice', 'client-setup-step', 'tickets'],
  ['onboarding is blocked', 'client-setup-step', 'tickets'],
  ['setup ticket did not save', 'client-setup-step', 'tickets'],
  ['wrong company on my open steps', 'client-privacy', 'tickets'],
  ['charged twice during setup step', 'client-payment', 'payments'],
  ['customer login failed', 'client-login', 'tickets'],
  ['invoice won’t save', 'client-save', 'tickets'],
  ['scheduled result overdue', 'client-automation', 'alerts?section=automations'],
  ['review staff checks', 'client-automation', 'alerts?section=automations'],
  ['automation stopped running', 'client-automation', 'alerts?section=automations'],
  ['charged twice during staff checks', 'client-payment', 'payments'],
  ['wrong company in staff checks', 'client-privacy', 'tickets'],
  ['first contact due', 'client-automation', 'alerts?section=automations'],
  ['staff automations', 'client-automation', 'alerts?section=automations'],
  ['invitation reminder', 'client-reminder', 'tickets'],
  ['invitation delivery pending', 'client-invitation', 'customers'],
  ['invitation email stopped', 'client-invitation', 'customers'],
  ['wrong company invitation email stopped', 'client-privacy', 'tickets'],
  ['check latest notice', 'client-reminder', 'tickets'],
  ['refresh notices', 'client-reminder', 'tickets'],
  ['notice retry', 'client-reminder', 'tickets'],
  ['refresh access', 'client-accountant', 'tickets'],
  ['grant access again', 'client-accountant', 'tickets'],
  ['accountant reminder', 'client-reminder', 'tickets'],
  ['wrong company in invitation reminder', 'client-privacy', 'tickets'],
  ['company role did not save', 'client-role', 'tickets'],
  ['employee lost permission after role change', 'client-role', 'tickets'],
  ['branch roles', 'client-role', 'tickets'],
  ['wrong company after role change', 'client-privacy', 'tickets'],
  ['accountant role change', 'client-accountant', 'tickets'],
  ['client accountant lost access', 'client-accountant', 'tickets'],
  ['invitation for auditor', 'client-accountant', 'tickets'],
  ['CA firm access', 'client-accountant', 'tickets'],
  ['accountant sees wrong company', 'client-privacy', 'tickets'],
  ['accountant charged twice', 'client-payment', 'payments'],
  ['reader sync stopped', 'client-attendance', 'tickets'],
  ['snoozed report', 'client-report', 'health'],
  ['remind me tomorrow report', 'client-report', 'health'],
  ['two activity links', 'client-report', 'health'],
  ['snoozed report from another company', 'client-privacy', 'tickets'],
  ['missing monthly report', 'client-report', 'health'],
  ['earlier link unconfirmed', 'client-report', 'health'],
  ['report still shows old filters', 'client-report', 'health'],
  ['old report link for wrong company', 'client-privacy', 'tickets'],
  ['scheduled activity links', 'client-report', 'health'],
  ['schedule a report', 'client-report', 'health'],
  ['report recipients', 'client-report', 'health'],
  ['activity report for wrong company', 'client-privacy', 'tickets'],
  ['stop invitation reminder emails', 'client-reminder', 'tickets'],
  ['mark as left', 'client-departure', 'tickets'],
  ['handover refused', 'client-departure', 'tickets'],
  ['choose a colleague who can answer HR requests', 'client-departure', 'tickets'],
  ['receiving colleague cannot open the case', 'client-departure', 'tickets'],
  ['check sign in and work', 'client-departure', 'tickets'],
  ['last working day', 'client-departure', 'tickets'],
  ['wrong company after employee departure', 'client-privacy', 'tickets'],
  ['charged twice after employee departure', 'client-payment', 'payments'],
  ['review schedule in invoice settings', 'staff-invoice-schedule', 'invoicing'],
  ['check saved schedule', 'staff-invoice-schedule', 'invoicing'],
  ['charged twice after automatic invoice reminder', 'client-payment', 'payments'],
  ['wrong company in invoice settings', 'client-privacy', 'tickets'],
  ['stop renewal reminders', 'client-followup', 'renewals'],
  ['renewal payment reminders', 'client-followup', 'renewals'],
  ['trial reminders after extension', 'client-followup', 'renewals'],
  ['resume follow ups', 'client-followup', 'renewals'],
  ['check saved follow-up', 'client-followup', 'renewals'],
  ['paying customers gone quiet', 'client-inactivity', 'customers'],
  ['stalled trial', 'client-inactivity', 'customers'],
  ['two people claimed the same client', 'staff-queue', 'home'],
  ['refresh queue', 'staff-queue', 'home'],
  ['called me twice', 'staff-queue', 'home'],
  ['not today', 'staff-queue', 'home'],
  ['duplicate call for the wrong company', 'client-privacy', 'tickets'],
  ['charged twice and called twice', 'client-payment', 'payments'],
  ['withdraw a pending invitation', 'client-invite-withdraw', 'customers'],
  ['cancel an invite', 'client-invite-withdraw', 'customers'],
  ['invitation withdrawal failed', 'client-invite-withdraw', 'customers'],
  ['invite withdrawn wrong company', 'client-privacy', 'tickets'],
  ['withdraw invitation employee left', 'client-departure', 'tickets'],
  ['replace invitation', 'client-invite-change', 'customers'],
  ['change invitation access', 'client-invite-change', 'customers'],
  ['check latest invitation', 'client-invite-change', 'customers'],
  ['invitation changed during review', 'client-invite-change', 'customers'],
  ['another company stalled trial', 'client-privacy', 'tickets'],
  ['invoice email wrong company', 'client-privacy', 'tickets'],
  ['charged twice first invoice email', 'client-payment', 'payments'],
  ['invoice email missing', 'client-invoice-email', 'invoices'],
  ['check invoice status', 'client-invoice-email', 'invoices'],
  ['first invoice missing', 'client-first-invoice', 'customers'],
  ['new subscription interrupted', 'client-first-invoice', 'customers'],
  ['offer changed while reviewing', 'staff-offer', 'offers'],
  ['discount code missing in demo pricing', 'staff-offer', 'offers'],
  ['one place left on offer', 'staff-offer', 'offers'],
  ['offer paused but charged twice', 'client-payment', 'payments'],
  ['offer changed and shows wrong company', 'client-privacy', 'tickets'],
  ['stalled trial quote', 'client-quote', 'demos'],
  ['no price book is published', 'staff-prices', 'demoPricing'],
  ['no published plan is available for demo quotes', 'staff-prices', 'demoPricing'],
  ['could not check demo prices', 'staff-prices', 'demoPricing'],
  ['can I quote sample prices?', 'staff-prices', 'demoPricing'],
  ['practice estimate', 'staff-prices', 'demoPricing'],
  ['quote from a different company with sample prices', 'client-privacy', 'tickets'],
  ['charged twice with sample prices', 'client-payment', 'payments'],
  ['Review access', 'client-seats', 'tickets'],
  ['unused seat', 'client-seats', 'tickets'],
  ['member never signed in', 'client-seats', 'tickets'],
  ['away for 30+ days', 'client-seats', 'tickets'],
  ['seat counts could not be loaded', 'client-seats', 'tickets'],
  ['wrong company in unused seats', 'client-privacy', 'tickets'],
  ['trial needs handover', 'staff-sales-owner', 'my-work'],
  ['check saved handover', 'staff-sales-owner', 'my-work'],
  ['change renewal owner', 'staff-sales-owner', 'my-work'],
  ['demo handover', 'staff-sales-owner', 'my-work'],
  ['wrong company on demo handover', 'client-privacy', 'tickets'],
  ['renewal owner double charge', 'client-payment', 'payments'],
  ['needs handover', 'staff-ticket-owner', 'tickets'],
  ['hand over ticket with overdue call', 'staff-ticket-owner', 'tickets'],
  ['assign a support ticket', 'staff-ticket-owner', 'tickets'],
  ['ticket owner for wrong company', 'client-privacy', 'tickets'],
  ['overdue call alert', 'client-callback', 'tickets'],
  ['missed support callback', 'client-callback', 'tickets'],
  ['Request a billing callback', 'client-callback', 'tickets'],
  ['just one call please', 'client-callback', 'tickets'],
  ['call me back about a trial', 'client-callback', 'tickets'],
  ['one-time callback after being charged twice', 'client-payment', 'payments'],
  ['billing callback for the wrong company', 'client-privacy', 'tickets'],
  ['declined trial callback', 'client-followup', 'renewals'],
  ['charged twice after stopping renewal reminders', 'client-payment', 'payments'],
  ['another company trial reminders', 'client-privacy', 'tickets'],
  ['cancel my plan', 'client-stop', 'customers'],
  ['stop renewing after trial', 'client-stop', 'customers'],
  ['turn renewal back on', 'client-stop', 'customers'],
  ['cancel subscription now', 'client-stop', 'customers'],
  ['renewal is off but I was charged twice', 'client-payment', 'payments'],
  ['stop renewal for the wrong company', 'client-privacy', 'tickets'],
  ['my renewal payment failed', 'client-payment', 'payments'],
  ['money left my account', 'client-payment', 'payments'],
  ['two debits for renewal', 'client-payment', 'payments'],
  ['UPI is pending', 'client-payment', 'payments'],
  ['Books supplier UPI failed', 'client-books-payment', 'tickets'],
  ['other client’s records after payment', 'client-privacy', 'tickets'],
  ['Another company’s invoice has a double charge', 'client-privacy', 'tickets'],
  ["I can see a different company's ticket", 'client-privacy', 'tickets'],
  ['Check the original task', 'client-check', 'tickets'],
  ['With Support again', 'client-check', 'tickets'],
  ['Check your answer', 'client-check', 'tickets'],
  ['Waiting for you', 'client-ticket', 'tickets'],
  ['Check owner', 'client-ticket', 'tickets'],
  ['Move to People', 'client-plan-request', 'tickets'],
  ['Ask for another change', 'client-plan-request', 'tickets'],
  ['plan change ticket missing', 'client-plan-request', 'tickets'],
  ['Retry same request', 'client-plan-request', 'tickets'],
  ['plan request saved', 'client-plan-request', 'tickets'],
  ['plan change request charged twice', 'client-payment', 'payments'],
  ['wrong company on plan request', 'client-privacy', 'tickets'],
  ['Work disappeared', 'client-ticket', 'tickets'],
  ['With CLOR', 'client-ticket', 'tickets'],
  ['Retry same reply', 'client-ticket', 'tickets'],
  ['Still not working', 'client-check', 'tickets'],
  ['Retry same result', 'client-check', 'tickets'],
  ['ticket reopened', 'client-check', 'tickets'],
  ['client check failed', 'client-check', 'tickets'],
  ['invitation import stopped', 'client-import', 'tickets'],
  ['branches CSV duplicate rows', 'client-import', 'tickets'],
  ['recheck unfinished rows', 'client-import', 'tickets'],
  ['subscription export missing rows', 'staff-export', 'subscriptions'],
  ['next plan estimate', 'staff-export', 'subscriptions'],
  ['missing regular price', 'client-renewal', 'subscriptions'],
  ['missing renewal price', 'client-renewal', 'subscriptions'],
  ['my offer ended', 'client-renewal', 'subscriptions'],
  ['discount expired', 'client-renewal', 'subscriptions'],
  ['missing regular price in MRR', 'staff-insight-rates', 'insights'],
  ['missing regular price charged twice', 'client-payment', 'payments'],
  ['another company missing regular price', 'client-privacy', 'tickets'],
  ['regular plan price is missing', 'client-renewal', 'subscriptions'],
  ['renewal price needs confirmation', 'client-renewal', 'subscriptions'],
  ['renewal price needs confirmation charged twice', 'client-payment', 'payments'],
  ['another company on renewal price needs confirmation', 'client-privacy', 'tickets'],
  ['renewal estimate charged twice', 'client-payment', 'payments'],
  ['download users CSV', 'staff-users-export', 'users'],
  ['directory sign-in', 'staff-users-export', 'users'],
  ['user status filter', 'staff-users-export', 'users'],
  ['directory download for another company', 'client-privacy', 'tickets'],
  ['export demo requests CSV', 'staff-demo-export', 'demos'],
  ['demo download list changed', 'staff-demo-export', 'demos'],
  ['trial follow-ups stopped in demo CSV', 'staff-demo-export', 'demos'],
  ['another company in demo export', 'client-privacy', 'tickets'],
  ['webhook failed', 'client-webhook', 'tickets'],
  ['leave update missing in another app', 'client-webhook', 'tickets'],
  ['payment webhook failed', 'client-payment', 'payments'],
  ['webhook sent data to the wrong company', 'client-privacy', 'tickets'],
  ['Tally import duplicated vouchers', 'client-tally', 'tickets'],
  ['wrong company in a subscription export', 'client-privacy', 'tickets'],
  ['invoice under review', 'client-payment', 'payments'],
  ['Finance review', 'client-payment', 'payments'],
  ['receipt total', 'client-payment', 'payments'],
  ['tax withheld', 'client-payment', 'payments'],
  ['payment confirmation missing', 'client-payment', 'payments'],
  ['invoice still unpaid', 'client-payment', 'payments'],
  ['Books invoice under review', 'client-books-payment', 'tickets'],
  ['wrong company on invoice under review', 'client-privacy', 'tickets'],
  ['invoice charged twice', 'client-payment', 'payments'],
  ['Books vendor payment missing', 'client-books-payment', 'tickets'],
  ['charged twice for Books renewal', 'client-payment', 'payments'],
  ['wrong company after payment', 'client-privacy', 'tickets'],
])('gives a specific handover for %s', (query, id, destination) => {
  const screens = Object.keys(guides).map(path => ({ path }));
  expect(operatorQuestions(query, screens)).toMatchObject([{ id, destination, note: expect.any(String) }]);
});

it('lists each client call once in help and in the shortcut picker', () => {
  const calls = operatorQuestions('', Object.keys(guides).map(path => ({ path }))).filter(q => q.team);
  for (const { caller, note } of calls) {
    expect(caller).toEqual(expect.any(String));
    expect(caller).not.toMatch(/https?:|Ops →|incident channel|ticket ID/i);
    expect(note).not.toContain(caller);
  }
  for (const key of ['id', 'label', 'title', 'caller']) expect(new Set(calls.map(q => q[key])).size).toBe(calls.length);
});

it('keeps staff recovery and unrelated questions out of customer billing', () => {
  const screens = Object.keys(guides).map(path => ({ path }));
  expect(operatorQuestions('staff not signing in to Console', screens)).toMatchObject([{ path: '/sign-in' }]);
  expect(suggestedGuides('staff not signing in to Console')).toEqual(['sign-in']);
  expect(operatorQuestions('console login failed', screens)).toMatchObject([{ path: '/sign-in' }]);
  for (const query of ['lost my phone and authenticator', 'paid leave', 'bank reconciliation', 'Books vendor payment']) {
    expect(operatorQuestions(query, screens).some(q => q.team === 'Billing')).toBe(false);
  }
});

it.each(['private999', 'demo trial private999'])('keeps the search in memory for %s and clears it after leaving', async query => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(api, 'me').mockResolvedValue({ id: 'staff', name: 'Operator', role: 'VIEWER', authenticator: true, needsCode: false });
  vi.spyOn(api, 'notifications').mockResolvedValue({ events: [] });
  vi.spyOn(api, 'overview').mockResolvedValue(overview.data);
  vi.spyOn(api, 'incidents').mockResolvedValue(feed.data);
  vi.spyOn(api, 'releases').mockResolvedValue(releases.data);
  const user = userEvent.setup();
  render(<App />);
  await user.type(await screen.findByRole('searchbox', { name: 'Search the Knowledge base' }), query + '{Enter}');
  expect(await screen.findByLabelText('Search articles')).toHaveValue(query);
  expect(window.location.pathname + window.location.search).toBe('/knowledge');
  expect(window.history.state).toEqual({});
  expect(document.querySelector('a[href*="private999"]')).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Daily overview' }));
  await user.click(screen.getByRole('link', { name: 'Knowledge base' }));
  expect(await screen.findByLabelText('Search articles')).toHaveValue('');
});

it('prioritises customer warnings, links to the correct incident, and labels sample data', () => {
  const alarms = { data: { ...feed.data, preview: true, alarms: [{ state: 'ALARM', id: 'clor-api-errors', changedAt: 1000 }],
    incidents: [{ id: 'case 2', alarmId: 'clor-api-errors', detectedAt: 1000, owner: 'Lee', step: 'INVESTIGATING' }] } };
  const advice = shiftAdvice(overview, alarms, releases, 'VIEWER');
  expect(advice).toMatchObject({ tone: 'bad', preview: true, href: '/monitoring?incident=case%202' });
  expect(advice.detail).toContain('Lee');
  expect(advice.detail).toContain('save');
});

it('does not report all clear while waiting, missing a check or after a failed refresh', () => {
  const evidence = { target: 'a'.repeat(40), status: 'CHECKED', rows: [{ id: 'api', status: 'CHECKED' }] };
  expect(shiftAdvice(overview, feed, { data: { ...releases.data, evidence } }).tone).toBe('ok');
  expect(shiftAdvice(overview, feed, releases).tone).toBe('warn');
  for (const waiting of [null, { since: 'rel-abc', complete: false, pulls: [{ number: 7 }] }, { since: 'rel-abc', complete: true, pulls: [] }]) {
    expect(shiftAdvice(overview, feed, { data: { ...releases.data, waiting } })).toMatchObject({ tone: 'warn', href: '/releases' });
  }
  expect(shiftAdvice({ loading: true }, feed, releases).href).toBeNull();
  expect(shiftAdvice({ ...overview, error: Error() }, feed, releases).href).toBe('/overview');
  expect(shiftAdvice(overview, { ...feed, error: Error() }, releases).href).toBe('/monitoring');
  expect(shiftAdvice(overview, { data: { reachable: true, alarms: [] } }, releases).tone).toBe('warn');
  expect(shiftAdvice(overview, feed, { ...releases, error: Error() }).tone).toBe('warn');
  expect(shiftAdvice({ data: { rows: [{ key: 'api', tone: 'bad', checkedAt: 1 }] } }, feed, releases).href).toBe('/control?task=health');
  const waiting = { data: { reachable: true, next: 'BUSY', runs: [{ id: 72, status: 'waiting' }] } };
  expect(shiftAdvice(overview, feed, waiting, 'VIEWER').detail).toContain('Notify');
  expect(shiftAdvice(overview, feed, waiting, 'OWNER').detail).toContain('Confirm');
});

it('copies only a safe practice handover and labels an unavailable alert as unknown', async () => {
  const user = userEvent.setup();
  const incident = { id: 'case-1', alarmId: 'clor-api-errors', owner: 'Private name', events: [{ note: 'Private records' }] };
  render(<IncidentBrief preview available={false} incident={incident} alarm={{ state: 'OK', detail: 'Private contact' }} />);
  await user.click(screen.getByText('Prepare an internal handover'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const text = await navigator.clipboard.readText();
  expect(screen.getByRole('status')).toHaveTextContent('Practice copy only');
  expect(screen.queryByText(/Send it privately|Share this with/)).toBeNull();
  expect(text).toContain('PRACTICE ONLY');
  expect(text).toContain('case-1');
  expect(text).toContain('Current status unknown');
  expect(text).not.toMatch(/Private|Warning cleared/);
});

it('creates a single setup key even when React repeats the setup effect', async () => {
  const setup = vi.spyOn(api, 'setupAuthenticator').mockResolvedValue({ qr: '/test.png', secret: 'example' });
  render(<React.StrictMode><Enrol me={{ name: 'Operator' }} /></React.StrictMode>);
  await screen.findByAltText('QR code for your authenticator app');
  expect(setup).toHaveBeenCalledTimes(1);
});

it('keeps a shared browser’s read state separate even with a previous service version', async () => {
  vi.spyOn(api, 'notifications').mockResolvedValue({ events: [{ id: 'alert' }] });
  for (const [member, unread] of [['a', 1], ['b', 1], ['a', 0], [undefined, 1], [undefined, 1]]) {
    const { result, unmount } = renderHook(() => useNotifications(member));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.unread).toBe(unread);
    act(() => result.current.markSeen(['alert']));
    unmount();
  }
  expect(localStorage.getItem('clor.console.notifications.undefined')).toBeNull();
});

it('keeps a newer failure visible if an earlier request finally succeeds', async () => {
  let resolve;
  const old = new Promise(done => { resolve = done; });
  const load = vi.fn().mockReturnValueOnce(old).mockRejectedValueOnce(Error('offline'));
  const { result } = renderHook(() => useLoad(load));
  await act(() => result.current.reload());
  await act(async () => { resolve('working'); await old; });
  expect(result.current.error.message).toBe('offline');
  expect(result.current.data).toBeNull();
});

it('distinguishes missing readings from cleared warnings and withholds stale actions', () => {
  const show = (alarms, error) => <GuardProvider><CloudIncidents canEdit result={{ data: { ...feed.data, alarms }, error }} alarmId="alert" /></GuardProvider>;
  const { rerender } = render(show([]));
  expect(screen.getByText(/No alert readings/)).toBeVisible();
  rerender(show([{ id: 'alert', state: 'OK' }]));
  expect(screen.getByText(/This warning has cleared/)).toBeVisible();
  const active = [{ id: 'alert', state: 'ALARM', title: 'Example warning', changedAt: 1000, firstCheck: 'Review the logs' }];
  rerender(show(active));
  expect(screen.getByRole('button', { name: 'Track incident' })).toBeEnabled();
  expect(screen.getByText('Warning active')).toBeVisible();
  expect(screen.getByText('Review the logs')).not.toBeVisible();
  screen.getByText('Engineering checks').click();
  expect(screen.getByText('Review the logs')).toBeVisible();
  rerender(show(active, Error('offline')));
  expect(screen.queryByRole('button', { name: 'Track incident' })).toBeNull();
  expect(screen.queryByText('Example warning')).toBeNull();
  expect(screen.getByText(/Cloud alerts could not be refreshed/)).toBeVisible();
});

it('keeps an incomplete response from suggesting there is no urgent work', () => {
  for (const data of [{ reachable: true, runs: [] }, { reachable: true, next: 'BUSY' }, { reachable: true, next: 'UNRECOGNISED', runs: [] },
    { reachable: true, next: 'BUSY', runs: [] }, { reachable: true, next: 'NOTHING', runs: [null] }]) {
    expect(shiftAdvice(overview, feed, { data }, 'VIEWER')).toMatchObject({ tone: 'warn', href: '/releases' });
  }
});

it('practises a first shift with feedback, a fresh start and no outgoing message', async () => {
  const user = userEvent.setup();
  const copy = vi.spyOn(navigator.clipboard, 'writeText');
  const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error());
  const button = name => screen.getByRole('button', { name });
  render(<FirstShift />);
  const start = button(/New to Console/);
  await user.click(start);
  expect(screen.getByRole('heading')).toHaveFocus();
  await user.click(button(/Every CLOR app/));
  expect(screen.getByRole('status')).toHaveTextContent('Try again');
  expect(screen.queryByRole('button', { name: 'Next question' })).toBeNull();
  for (const choice of [/Saving invoices may/, /Contact Meera/, /PRACTICE-7 · Two reports/, /Ask support to check/]) {
    await user.click(button(choice));
    expect(screen.getByRole('status')).toHaveTextContent('That’s right');
    await user.click(button(/Next question|Finish practice/));
    expect(screen.getByRole('heading')).toHaveFocus();
  }
  expect(screen.getByRole('heading')).toHaveTextContent('Practice complete');
  await user.click(button('Practise again'));
  expect(screen.getByRole('heading')).toHaveTextContent('Practice 1 of 4');
  await user.click(button(/Every CLOR app/));
  await user.click(button('Exit practice'));
  expect(start).toHaveFocus();
  await user.click(start);
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  expect(copy).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ['demo quote did not save', 'Price or approval', 'Billing', 'demos'],
  ['another plan change waiting on trial', 'Price or approval', 'Billing', 'demos'],
  ['trial quote decision pending', 'Price or approval', 'Billing', 'demos'],
  ['free trial quote', 'Price or approval', 'Billing', 'demos'],
  ['demo pricing', 'Price or approval', 'Billing', 'demos'],
  ['quote shows wrong company', 'Wrong company', 'Support', 'tickets'],
  ['who can approve this quote?', 'Price or approval', 'Billing', 'demos'],
  ['approval for an expired discount', 'Price or approval', 'Billing', 'demos'],
  ['company setup', 'Company setup', 'Sales', 'demos'],
  ['set up my company', 'Company setup', 'Sales', 'demos'],
  ['onboarding checklist', 'Company setup', 'Sales', 'demos'],
  ['setup link shows another company', 'Wrong company', 'Support', 'tickets'],
  ['demo call back', 'Book a demo', 'Sales', 'demos'],
  ['we were promised more free days', 'Free trial', 'Sales', 'trials'],
  ['free trial ending', 'Free trial', 'Sales', 'trials'],
  ['renewal approval', 'Next bill', 'Billing', 'subscriptions'],
  ['invitation expired', 'Invitation link', 'Support', 'customers'],
  ['joining link missing', 'Invitation link', 'Support', 'customers'],
  ['invite shows another company', 'Wrong company', 'Support', 'tickets'],
  ['client lost access', 'Missing access', 'Support', 'tickets'],
  ['client sees another company after login', 'Wrong company', 'Support', 'tickets'],
])('routes %s to the right team without suggesting software approval', (query, label, team, destination) => {
  const screens = Object.keys(guides).map(path => ({ path }));
  expect(operatorQuestions(query, screens)).toMatchObject([{ label, team, destination }]);
  expect(operatorQuestions(query, screens.filter(s => s.path !== '/control'))).toEqual([]);
});

it('puts the company checklist first when the client describes a broken setup link', () => {
  const screens = Object.keys(guides).map(path => ({ path }));
  const [blocked] = operatorQuestions('company setup step stuck', screens);
  expect(blocked.id).toBe('client-setup-step');
  expect(blocked.team).toBe('Support');
  const [guide] = operatorQuestions("my setup link won't open after sign-in", screens);
  expect(guide.id).toBe('client-setup');
  expect(guide.first).toContain('no extra access');
  expect(guide.verify).toContain('Admin Centre → Home → Company setup');
  expect(operatorQuestions('set up my authenticator', screens).some(q => q.id === 'client-setup')).toBe(false);
});

it('expands the specific setup answer even when a general sign-in answer also matches', async () => {
  const user = userEvent.setup();
  const { default: OperatorGuide } = await import('./OperatorGuide');
  const screens = Object.keys(guides).map(path => ({ path, label: path }));
  render(<OperatorGuide role="VIEWER" current={screens[0]} screens={screens} go={vi.fn()} />);
  await user.click(screen.getByText('How to use this page'));
  await user.type(screen.getByRole('searchbox'), "my setup link won't open after sign-in");
  expect(screen.getByText(/The link opens a checklist/)).toBeVisible();
  await user.clear(screen.getByRole('searchbox'));
  await user.type(screen.getByRole('searchbox'), 'setup link shows another company');
  expect(screen.queryByText(/The link opens a checklist/)).toBeNull();
  expect(screen.getByText(/Alert the security lead/)).toBeVisible();
});

it('guides a Viewer through an uncertain plan request without sharing client information', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="client-plan-request" />);
  expect(screen.getByText(/Retry same request/)).toHaveTextContent('Check Support');
  expect(screen.getByText(/No change to the plan or invoice/)).toBeVisible();
  expect(screen.getByText(/Before you finish/).parentElement).toHaveTextContent('one ticket');
  await user.click(screen.getByText('Prepare a note for Support'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toContain('existing plan request');
  expect(note).not.toMatch(/T-\d|@|₹/);
});

it('copies only the fixed staff note and leaves the search private', async () => {
  const user = userEvent.setup();
  const { default: OperatorGuide } = await import('./OperatorGuide');
  const screens = Object.keys(guides).map(path => ({ path, label: path }));
  render(<OperatorGuide role="VIEWER" current={screens[0]} screens={screens} go={vi.fn()} />);
  await user.click(screen.getByText('How to use this page'));
  await user.type(screen.getByRole('searchbox'), 'quote approval secret999');
  expect(screen.queryByText('Who can approve a release?')).toBeNull();
  expect(screen.getByText('Demo requests')).toBeVisible();
  expect(screen.getByText(/Which apps did you ask for/)).toBeVisible();
  expect(screen.getByText(/Check saved quote/)).toHaveTextContent('Check subscription status');
  expect(screen.getByText(/Latest request for this quote/)).toHaveTextContent('A different plan change may also be waiting');
  expect(screen.getByText(/A pending discount/)).toHaveTextContent('turned down, withdrawn, expired or not applied');
  expect(screen.queryByRole('link', { name: /Open Demo requests/ })).toBeNull();
  await user.click(screen.getByText('Prepare a note for Billing'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toContain('compare the saved quote');
  expect(note).toContain('users, employees or companies');
  expect(note).not.toContain('secret999');
  expect(note).not.toContain('Which apps did you ask for');
  await user.clear(screen.getByRole('searchbox'));
  await user.type(screen.getByRole('searchbox'), 'free trial');
  expect(screen.queryByText('Prepare a note for Billing')).toBeNull();
  expect(screen.queryByText(/Which apps did you ask for/)).toBeNull();
  expect(screen.getByText(/Please keep your current account/)).toBeVisible();
  expect(screen.getByText(/IST means India time/)).toBeVisible();
  expect(screen.getByText(/check the latest date before anyone adds days again/)).toBeVisible();
  expect(screen.getByText(/If the dates disagree or access still fails/)).toBeVisible();
  await user.click(screen.getByText('Prepare a note for Sales'));
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('Denied'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  expect(await screen.findByText(/Select and copy the text above/)).toBeVisible();
});

it('separates the opener from the last progress update and keeps both out of copied text', async () => {
  const user = userEvent.setup();
  const incident = { id: 'case-2', alarmId: 'clor-api-errors', owner: 'Meera', events: [
    { step: 'OPEN', actor: 'Meera' },
    { step: 'INVESTIGATING', actor: 'Ravi' },
    { step: 'FIX_IN_PROGRESS', actor: 'Anu', note: 'private engineering note' },
    { kind: 'REQUEST', actor: 'Lee' },
  ] };
  const alarm = { id: incident.alarmId, state: 'ALARM' };
  vi.spyOn(api, 'incidents').mockResolvedValue({ preview: false, reachable: true, alarms: [alarm], incidents: [incident] });
  render(<IncidentBrief incident={incident} preview={false} validUntil={Date.now() + 300000} available alarm={alarm} />);
  expect(screen.getByText('Anu')).toBeVisible();
  expect(screen.queryByText('Lee')).toBeNull();
  await user.click(screen.getByText('Prepare an internal handover'));
  expect(screen.getByText('Meera')).toBeVisible();
  expect(screen.getByText(/ask your shift lead/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const text = await navigator.clipboard.readText();
  expect(text).not.toMatch(/Meera|Ravi|Anu|Lee|private engineering note/);
  expect(text).toContain('who is investigating');
  expect(screen.getByRole('status')).toHaveTextContent('Nothing was sent');
});

it('gives a fallback for an unknown contact without guessing the investigator', async () => {
  const user = userEvent.setup();
  const item = { id: 'case-3', alarmId: 'clor-api-errors', owner: ' ', step: 'OPEN', events: [] };
  const data = { ...feed.data, alarms: [{ id: item.alarmId, state: 'ALARM' }], incidents: [item] };
  expect(shiftAdvice(overview, { data }, releases, 'VIEWER').detail).toContain('Ask the engineer on duty');
  render(<IncidentBrief incident={item} available={false} />);
  expect(screen.getByText(/No investigation update/)).toBeVisible();
  await user.click(screen.getByText('Prepare an internal handover'));
  expect(screen.getByText(/Contact the engineer on duty/)).toBeVisible();
  for (const q of ['who do I call?', 'no reply', 'who is investigating', 'on-call']) {
    expect(operatorQuestions(q, [{ path: '/monitoring' }])[0].contact).toContain('shift lead');
    expect(operatorQuestions(q, [])).toEqual([]);
  }
});

it('keeps a repeated warning accessible without offering a duplicate tracking action', async () => {
  const user = userEvent.setup();
  const incident = { id: 'older', alarmId: 'clor-api-errors', owner: 'Mira', detectedAt: 1000, step: 'OPEN', events: [] };
  const alarm = { id: incident.alarmId, state: 'ALARM', changedAt: 2000 };
  const data = { ...feed.data, alarms: [alarm], incidents: [incident] };
  render(<GuardProvider><CloudIncidents canEdit alarmId={alarm.id} result={{ data }} /></GuardProvider>);
  expect(screen.getByRole('list', { name: 'Alerts that need attention' }).firstChild).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Track incident' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Open existing incident' }));
  expect(screen.getByRole('button', { name: /Opened by Mira/ })).toHaveFocus();
  expect(screen.getByText(/A separate warning is active/, { selector: 'p' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Check the separate active warning' })).toHaveAttribute('href', '#alarm-clor-api-errors');
  expect(screen.getAllByText('Warning active')).toHaveLength(1);
});

it('requires an actual later reading before describing a warning as cleared in a handover', () => {
  const show = changedAt => <IncidentBrief incident={{ id: 'earlier', alarmId: 'alert', detectedAt: 2000, events: [] }}
    preview={false} validUntil={Date.now() + 300000} available alarm={{ id: 'alert', state: 'OK', changedAt }} />;
  const { rerender } = render(show(null));
  expect(screen.getByText(/Current status unknown/)).toBeInTheDocument();
  rerender(show(1000));
  expect(screen.getByText(/Current status unknown/)).toBeInTheDocument();
  rerender(show(3000));
  expect(screen.getByText(/Warning cleared/)).toBeInTheDocument();
});

it('explains how to find an invitation and who can replace it', () => {
  const [answer] = operatorQuestions('invitation expired', Object.keys(guides).map(path => ({ path })));
  expect(answer.first).toContain('Search by email');
  expect(answer.first).toContain('Check invitation emails');
  expect(answer.first).toContain('without sending another email');
  expect(answer.contact).toContain('Support can search waiting and expired links');
  expect(answer.contact).toContain('Console cannot send links');
  expect(answer.verify).toContain('cancels the old one');
});

it('moves directly to help search and returns focus without leaving private text behind', async () => {
  const user = userEvent.setup();
  const home = { path: '/', label: 'Daily overview' };
  render(<OperatorGuide current={home} screens={[home]} role="VIEWER" go={vi.fn()} />);
  const summary = screen.getByText('How to use this page').closest('summary');
  await user.click(summary);
  await user.click(screen.getByRole('button', { name: 'Find an answer' }));
  const input = screen.getByLabelText('Find a task or explain a word');
  expect(input).toHaveFocus();
  await user.keyboard('backup{Escape}');
  expect(input).toHaveValue('');
  expect(input).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(summary).toHaveFocus();
  expect(summary.closest('details').open).toBe(false);
  await user.keyboard('{Enter}');
  await user.type(input, 'forgot my code');
  await user.click(screen.getByRole('button', { name: 'Close guide' }));
  expect(summary).toHaveFocus();
  await user.click(summary);
  expect(input).toHaveValue('');
});

it.each(['call result unconfirmed', 'check latest history', 'saved call checked'])('explains how Sales can verify a lost callback result for %s', query => {
  const [answer] = operatorQuestions(query, Object.keys(guides).map(path => ({ path })));
  expect(answer).toMatchObject({ id: 'client-demo', team: 'Sales', destination: 'demos' });
  expect(answer.advice.hint).toContain('Check latest history');
  expect(answer.advice.choices['Another person recorded it']).toContain('named colleague');
  expect(answer.advice.choices['Result unconfirmed']).toContain('Check again');
  expect(answer.advice.choices['Access lost']).toContain('authorised Sales lead');
  expect(answer.advice.choices['Saved call checked']).toContain('Do not record it twice');
  expect(answer.note).toContain('before another call');
  expect(answer.verify).toContain('pause calls');
  expect(answer.verify).toContain('owner and next date');
});

it('helps a first-time operator check a missed callback after trial setup', () => {
  const [answer] = operatorQuestions('waiting for a callback', Object.keys(guides).map(path => ({ path })));
  expect(answer.id).toBe('client-demo');
  expect(answer.first).toContain('India time');
  expect(answer.contact).toContain('latest call result, even if the trial has started');
  expect(answer.contact).toContain('Console cannot book or place calls');
  expect(answer.contact).toContain('Check contact status');
  expect(answer.contact).toContain('return only a call the client asked for');
  expect(answer.verify).toContain('What the team did');
});

it.each(['waiting for support', 'ticket update', 'ticket confirmation', 'T-9499', 'I reviewed the conversation', 'Refresh ticket'])('guides a caller with an existing case for %s', query => {
  const [answer] = operatorQuestions(query, Object.keys(guides).map(path => ({ path })));
  expect(answer).toMatchObject({ id: 'client-ticket', team: 'Support', destination: 'tickets' });
  expect(answer.first).toContain('Members see tickets they opened');
  expect(answer.first).toContain('Retry same ticket or Retry same reply');
  expect(answer.contact).toContain('Waiting for you');
  expect(answer.contact).toContain('lets you continue without sending anything');
  expect(answer.verify).toContain('For Closed');
  expect(answer.note).not.toContain('9499');
});

it('prioritises privacy over ticket search', () => {
  expect(operatorQuestions('wrong company on my ticket', Object.keys(guides).map(path => ({ path }))))
    .toMatchObject([{ id: 'client-privacy' }]);
});

it('keeps Console team roles separate from client company roles', () => {
  expect(operatorQuestions('Console role change', Object.keys(guides).map(path => ({ path }))).some(q => q.id === 'client-role')).toBe(false);
});

it.each(clientQuestions)('finds $id by both its displayed title and its shortcut label', q => {
  const screens = Object.keys(guides).map(path => ({ path }));
  for (const text of [q.label, q.title]) {
    expect(text).toEqual(expect.stringMatching(/\S/));
    expect(suggestedGuides(text)).toEqual([q.id]);
    expect(operatorQuestions(text, screens)).toMatchObject([{ id: q.id, destination: q.destination }]);
  }
  expect(knowledgeArticles.find(a => a.id === q.id)).toMatchObject({
    title: q.title, links: [['Find Ops shortcuts', clientHelpHref(q)]],
  });
});

it('lets a Viewer browse a named ticket question and open only that handoff without searching', async () => {
  const screens = Object.keys(guides).map(path => ({ path, label: path }));
  const go = vi.fn();
  const user = userEvent.setup();
  render(<OperatorGuide role="VIEWER" current={screens[0]} screens={screens} go={go} />);
  await user.click(screen.getByText('How to use this page'));
  await user.click(screen.getByText('Common questions'));
  const summary = screen.getByText('A client is waiting for a ticket update');
  await user.click(summary);
  const ticket = within(summary.closest('details'));
  expect(ticket.getByText(/With CLOR means Support/)).toBeVisible();
  await user.click(ticket.getByRole('link', { name: 'Find Ops shortcuts' }));
  expect(go).toHaveBeenCalledWith('/control?task=operations&question=client-ticket');
});

it.each(['after the offer', 'discount ends', 'when my offer expires', 'free month', 'covered by offer', '100% off', '₹0 bill'])('separates estimates from payment requests for %s', query => {
  const [answer] = operatorQuestions(query, Object.keys(guides).map(path => ({ path })));
  expect(answer.id).toBe('client-renewal');
  expect(answer.first).toContain('After the offer');
  expect(answer.first).toContain('current add-ons and GST');
  expect(answer.first).toContain('do not request payment');
  expect(answer.contact).toContain('access date and renewal history');
});

it('directs a caller to the company tab and private report schedules', () => {
  const [answer] = operatorQuestions('report recipients', Object.keys(guides).map(path => ({ path })));
  expect(answer.caller).toContain('Security → Audit log → This company');
  expect(answer.contact).toContain('Add another recipient');
  expect(answer.verify).toContain('Never forward');
});

it.each([
  ['VIEWER', '/releases', 'send the test result to an engineer', 'You can change the release plan'],
  ['ENGINEER', '/releases', 'Only an owner can change the plan', 'You can change the release plan'],
  ['OWNER', '/releases', 'You can change the release plan', 'send the test result to an engineer'],
  ['VIEWER', '/monitoring', 'Ask an engineer to look up a request', 'You can look up a request'],
  ['ENGINEER', '/monitoring', 'Check the reference and client consent', 'Ask an engineer to look up a request'],
  ['VIEWER', '/pulls', 'Read the proposal', 'you can run full tests'],
  ['ENGINEER', '/pulls', 'Only an owner can merge it', 'you can run full tests, close the proposal or merge it'],
  ['OWNER', '/members', 'Only an owner can change staff access', 'You can look up a request'],
  ['UNKNOWN', '/control', 'Send failed checks to the engineer', 'you can run tests and prepare'],
])('explains actions and client impact for %s on %s', async (role, path, allowed, forbidden) => {
  const current = { path, label: guides[path].goal };
  render(<OperatorGuide current={current} screens={[current]} role={role} go={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByText('How to use this page'));
  const advice = screen.getByRole('heading', { name: 'What you can do here' }).nextElementSibling;
  expect(advice).toBeVisible();
  expect(advice).toHaveTextContent(allowed);
  expect(advice).not.toHaveTextContent(forbidden);
  expect(screen.getByText(guides[path].impact)).toBeVisible();
});

it('matches client consequences and role-specific actions only on the available pages', async () => {
  const screens = [{ path: '/', label: 'Daily overview' }, { path: '/releases', label: 'Releases' }];
  const show = role => <OperatorGuide role={role} current={screens[0]} screens={screens} go={vi.fn()} />;
  const { rerender } = render(show('VIEWER'));
  const user = userEvent.setup();
  await user.click(screen.getByText('How to use this page'));
  const search = screen.getByRole('searchbox');
  const matches = within(screen.getByRole('group', { name: 'Guide pages and definitions' }));
  await user.type(search, 'leaving an app out');
  expect(matches.getByRole('link')).toHaveAttribute('href', '/releases');
  await user.clear(search);
  await user.type(search, 'start publication');
  expect(matches.queryByRole('link')).toBeNull();
  rerender(show('OWNER'));
  expect(matches.getByRole('link')).toHaveAttribute('href', '/releases');
  rerender(show('VIEWER'));
  expect(matches.queryByRole('link')).toBeNull();
});

it.each([
  ['Sample prices', 'staff-prices'],
  ['no price book yet', 'staff-prices'],
  ['no suitable plan', 'staff-prices'],
  ['Seats in use', 'client-seats'],
  ['Not signing in', 'client-seats'],
])('keeps the Home and page answers in sync for %s', (text, id) => {
  expect(suggestedGuides(text)).toEqual([id]);
  const [answer] = operatorQuestions(text, Object.keys(guides).map(path => ({ path })));
  expect(answer.id).toBe(id);
  expect(answer.advice.label).toBeTruthy();
  expect(clientHelpHref(answer)).toBe('/control?task=operations&question=' + id);
});

it.each([
  'showing old plan after upgrading', 'wrong plan after approval', 'approved quote still on trial', 'upgrade not showing',
  'refresh billing', 'my plan has not changed', 'where is my new plan?',
  'Books paid subscription still on trial', 'a paid plan still shows free trial',
  'plan and seats still shows trial', 'subscription approved but still showing trial',
  'the trial is still showing after upgrade', 'new plan missing after approval',
])('helps a new operator check the agreed plan for "%s" in both search boxes', query => {
  const screens = Object.keys(guides).map(path => ({ path }));
  expect(operatorQuestions(query, screens)).toMatchObject([{ id: 'client-plan-check', destination: 'customers', team: 'Billing' }]);
  expect(suggestedGuides(query)).toEqual(['client-plan-check']);
});

it.each([
  ['wrong company after upgrade not showing', 'client-privacy'],
  ['charged twice for a paid plan still showing trial', 'client-payment'],
  ['I paid twice but the plan has not changed', 'client-payment'],
  ['money left my account but still on trial', 'client-payment'],
  ['still on trial how many days left', 'client-trial'],
  ['I paid plan fee but still on trial', 'client-payment'],
  ['paid subscription invoice but still on trial', 'client-payment'],
  ['already paid but still on trial', 'client-payment'],
  ['wrong plan after approval and invoice under review', 'client-payment'],
  ['can I quote a trial price', 'client-quote'],
  ['trial not opening', 'client-trial'],
])('keeps the right escalation for "%s"', (query, id) => {
  expect(suggestedGuides(query)[0]).toBe(id);
});

it('keeps trial approvals separate from other plan decisions in the Billing handover', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="client-quote" />);
  const status = screen.getByLabelText('What does the trial show in Ops?');
  for (const [choice, advice] of [
    ['Quote awaiting approval', /person who asked cannot approve/],
    ['Another plan change', /Check other change/],
    ['Deadline passed', /confirm whether it went through/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(advice);
  }
  expect(screen.getByRole('link', { name: /Open Demo requests in Ops/ })).toHaveAttribute('href', 'https://ops.clor.in/#/demos');
  await user.click(screen.getByText('Prepare a note for Billing'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toContain('compare the saved quote');
  expect(note).not.toMatch(/deadline passed|another plan change|quote awaiting approval|https:/i);
});

it('gives the Viewer a read-only plan check and a private Billing note', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="client-plan-check" />);
  expect(screen.getByText(/Refresh billing/)).toBeVisible();
  const status = screen.getByLabelText('What does Plan & seats show?');
  const advice = () => screen.getByRole('status', { name: 'Suggested next step' });
  for (const [choice, text] of [
    ['Free trial', /approval/i], ['Active with nothing unpaid', /estimate/i],
    ['Price or seats differ', /before GST/], ['Could not load', /Support/],
    ['Money left the account', /do not pay again/i],
  ]) {
    await user.selectOptions(status, choice);
    expect(advice()).toHaveTextContent(text);
  }
  expect(screen.getByRole('link', { name: /Open Accounts in Ops/ })).toHaveAttribute('href', 'https://ops.clor.in/#/customers');
  await user.click(screen.getByText('Prepare a note for Billing'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toMatch(/approved quote/i);
  expect(note).not.toMatch(/money left|payment confirmed|https:/i);
  await user.selectOptions(screen.getByLabelText('What does the client need?'), 'Free trial');
  expect(screen.queryByText(note)).toBeNull();
  expect(screen.queryByLabelText('What does Plan & seats show?')).toBeNull();
});

it('names the Ops Accounts screen for every account handover', () => {
  const questions = clientQuestions.filter(q => q.destination === 'customers');
  expect(questions.map(q => q.id)).toContain('client-first-invoice');
  for (const question of questions) expect(question.workspace).toBe('Accounts');
});

it('walks a Viewer through each missing activity link outcome without copying a client status', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="client-report" />);
  const status = screen.getByLabelText('Which status does the recipient see?');
  for (const [choice, text] of [
    ['No checks yet', /original filters/], ['Due or delayed', /30 minutes/],
    ['Remind me tomorrow', /9 am India time/], ['Two links together', /report dates/],
    ['Earlier link unconfirmed', /next link/], ['Link posted', /previous result/],
    ['No new link or muted', /Only the recipient/], ['Paused', /skips missed/],
    ['Access changed', /creator and the recipient/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(text);
  }
  expect(screen.getByRole('link', { name: /Open Background jobs in Ops/ })).toHaveAttribute('href', 'https://ops.clor.in/#/health');
  await user.click(screen.getByText('Prepare a note for Support'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toMatch(/number of delayed checks/);
  expect(note).not.toMatch(/access changed|https:|creator and the recipient/i);
  await user.selectOptions(screen.getByLabelText('What does the client need?'), 'Existing ticket');
  expect(screen.queryByText(note)).toBeNull();
  expect(screen.queryByLabelText('Which status does the recipient see?')).toBeNull();
});

it('guides a Viewer through user selections, roles and sign-in evidence without exposing the directory', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="staff-users-export" />);
  const status = screen.getByLabelText('What needs checking in Users?');
  for (const [choice, text] of [
    ['Fewer rows than expected', /ticked names/], ['Active or suspended', /specific company/],
    ['Sign-in looks different', /most recent successful/], ['List changed', /roles again/],
    ['Download unavailable', /Never borrow a sign-in/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(text);
  }
  await user.click(screen.getByText('Prepare a note for Support'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const copy = await navigator.clipboard.readText();
  expect(copy).toContain('selected people count');
  expect(copy).not.toMatch(/@|https:|unavailable|suspended|ticked names/i);
});

it('helps a Viewer check demo download scope and paused trial contact without sharing a file', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="staff-demo-export" />);
  const status = screen.getByLabelText('What happened with the demo download?');
  expect(screen.getByText(/This page only is selected first/)).toBeVisible();
  for (const [choice, text] of [
    ['Only one page arrived', /All matching rows/], ['More than 5,000 requests', /part of the list/],
    ['List changed', /total stays the same/], ['Trial follow-ups stopped', /separately requested/],
    ['Download unavailable', /Read-only staff cannot export/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(text);
  }
  await user.click(screen.getByText('Prepare a note for Sales'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toContain('selected pages');
  expect(note).not.toMatch(/stopped|unavailable|https:|@|list changed/i);
});

it('guides a Viewer through invitation withdrawal without putting the reported status into a handover', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="client-invite-withdraw" />);
  const status = screen.getByLabelText('What happened when the administrator tried to withdraw?');
  for (const [choice, text] of [
    ['Invitation changed', /newest request/], ['No reply or missing row', /does not prove withdrawal/],
    ['Withdrawn', /another invitation/], ['Already joined', /cannot remove a member/],
    ['Access changed', /account owner/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(text);
  }
  expect(screen.getByRole('link', { name: /Open Accounts in Ops/ })).toHaveAttribute('href', 'https://ops.clor.in/#/customers');
  await user.click(screen.getByText('Prepare a note for Support'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toContain('latest request time');
  expect(note).not.toMatch(/joined|withdrawn|https:|@|changed|missing row/i);
  await user.selectOptions(screen.getByLabelText('What does the client need?'), 'Existing ticket');
  expect(screen.queryByText(note)).toBeNull();
  expect(screen.queryByLabelText('What happened when the administrator tried to withdraw?')).toBeNull();
});

it('guides a Viewer through invitation delivery without putting the reported status into a handover', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="client-invitation" />);
  const status = screen.getByLabelText('Which invitation status can the administrator see?');
  for (const [choice, text] of [
    ['Email stopped', /Support ticket/], ['Delivery unconfirmed', /recipient first/],
    ['Delivery pending', /Wait for the current attempt/], ['Sent to the email service', /check spam/],
    ['Already joined', /sign-in and app access/], ['Expired or withdrawn', /confirm why access was removed/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(text);
  }
  expect(screen.getByRole('link', { name: /Open Accounts in Ops/ })).toHaveAttribute('href', 'https://ops.clor.in/#/customers');
  await user.click(screen.getByText('Prepare a note for Support'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const note = await navigator.clipboard.readText();
  expect(note).toContain('last email request');
  expect(note).not.toMatch(/expired|withdrawn|https:|access was removed/i);
  await user.selectOptions(screen.getByLabelText('What does the client need?'), 'Existing ticket');
  expect(screen.queryByText(note)).toBeNull();
  expect(screen.queryByLabelText('Which invitation status can the administrator see?')).toBeNull();
});

it('keeps the original attendance ticket and the private reader report separate from Engineering', () => {
  const [question] = operatorQuestions('reader sync stopped', [{ path: '/integrations' }]);
  expect(question.first).toContain('Report missing punches');
  expect(question.contact).toContain('same ticket');
  expect(question.contact).toContain('out of Console');
  expect(question.verify).toContain('switch to the reporting company');
  expect(question.verify).toContain('full register matches');
  expect(question.note).not.toContain('Reader report at opening');
});

it.each(['check branch access', 'no active branch assigned', 'app roles do not match assigned branches', 'branch check'])('explains a blocked member without changing access for %s', query => {
  const [answer] = operatorQuestions(query, Object.keys(guides).map(path => ({ path })));
  expect(answer).toMatchObject({ id: 'client-access', team: 'Support', destination: 'tickets' });
  expect(answer.advice.choices['No active branch']).toContain('Avoid sending another invitation');
  expect(answer.advice.choices['Role at another branch']).toContain('Roles by branch');
  expect(answer.advice.choices['No warning']).toContain('exact task');
  expect(answer.verify).toContain('only the intended company');
});

it.each(['trial countdown', 'stopped trial email', 'no trial email', 'trial ended email', 'number of days left changed'])('offers safe trial history checks for %s', query => {
  const screens = Object.keys(guides).map(path => ({ path }));
  const [question] = operatorQuestions(query, screens);
  expect(question).toMatchObject({ id: 'staff-trial-mail', destination: 'renewals', team: 'Billing' });
  expect(question.advice.choices['Countdown changed']).toContain('Leave it stopped');
  expect(question.advice.choices['After trial ends']).toContain('no advance warning');
  expect(operatorQuestions('charged twice ' + query, screens)[0].id).toBe('client-payment');
  expect(operatorQuestions('another company ' + query, screens)[0].id).toBe('client-privacy');
});

it.each(['review prices in Insights', 'MRR', 'confirm regular price', 'monthly recurring revenue'])('helps staff explain %s and prioritises a reported charge', query => {
  const screens = Object.keys(guides).map(path => ({ path }));
  expect(operatorQuestions(query, screens)[0]).toMatchObject({ id: 'staff-insight-rates', destination: 'insights', team: 'Billing' });
  expect(operatorQuestions('charged twice ' + query, screens)[0].id).toBe('client-payment');
  expect(operatorQuestions('another company ' + query, screens)[0].id).toBe('client-privacy');
});

it('takes a Viewer to Insights and explains how Billing resolves a missing price', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="staff-insight-rates" />);
  expect(screen.getByRole('link', { name: 'Open Insights in Ops' })).toHaveAttribute('href', 'https://ops.clor.in/#/insights');
  const status = screen.getByLabelText('What does Insights show?');
  for (const [option, advice] of [
    ['Confirm regular price', /draft on hold/], ['Zero amount', /add-ons and tax/],
    ['Records changed', /before downloading/], ['Price still missing', /existing case open/],
  ]) {
    await user.selectOptions(status, option);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(advice);
  }
  await user.click(screen.getByText('Prepare a note for Billing'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  expect(await navigator.clipboard.readText()).toContain('Review prices in Ops Insights');
});

it('guides a Viewer through renewal decisions and prepares a private Billing handover', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="staff-export" />);
  const status = screen.getByLabelText('What needs checking in Subscriptions?');
  for (const [choice, text] of [
    ['Price rises', /on or before renewal/], ['Blank or zero estimate', /blank is not zero/i],
    ['Fewer rows than expected', /5,000 subscriptions/], ['List changed', /different page/],
    ['Download unavailable', /Never borrow a sign-in/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(text);
  }
  await user.click(screen.getByText('Prepare a note for Billing'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const copy = await navigator.clipboard.readText();
  expect(copy).toContain('price at renewal');
  expect(copy).not.toMatch(/@|https:|unavailable|₹|5,000/i);
});

it('helps a Viewer distinguish a missing renewal price from a covered period', async () => {
  const user = userEvent.setup();
  const { ClientHelp } = await import('./ClientHandover');
  render(<ClientHelp initialQuestion="client-renewal" />);
  const status = screen.getByLabelText('What does Plan & seats show?');
  for (const [choice, text] of [
    ['Renewal price needs confirmation', /earlier renewal ticket/], ['Estimate only', /issued invoice/],
    ['Offer covers the plan', /paid add-ons/], ['Invoice already issued', /second payment/],
    ['No confirmation yet', /Leave any draft unissued/],
  ]) {
    await user.selectOptions(status, choice);
    expect(screen.getByRole('status', { name: 'Suggested next step' })).toHaveTextContent(text);
  }
  await user.click(screen.getByText('Prepare a note for Billing'));
  await user.click(screen.getByRole('button', { name: 'Copy handover' }));
  const copy = await navigator.clipboard.readText();
  expect(copy).toContain('any issued invoice');
  expect(copy).not.toMatch(/@|https:|unissued|₹/i);
});
