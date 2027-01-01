import { apiFetch } from '@platform/http';
import { shareWhile } from '@ui/utils/shareWhile';
import { deviceQuestion } from './draftModel';

/* The operator console's calls (server: routes/ops.ts, routes/billing.ts). No company headers: an operator is outside every account. */
const o = { skipWarehouseHeader: true, skipTenantHeaders: true };
const q = (params) => {
  const s = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== '' && v != null)).toString();
  return s ? `?${s}` : '';
};

export const opsMe = () => apiFetch('/ops/me', o);
/* A one-minute pass into the Engineering Console for this sign-in attempt; answers where to send the browser. */
export const opsConsoleGrant = (state) => apiFetch(`/ops/console-grant${q({ state })}`, o);
export const opsStartTwoFactor = (password) => apiFetch('/ops/two-factor/setup', { ...o, method: 'POST', body: { password } });
export const opsEnableTwoFactor = (code) => apiFetch('/ops/two-factor/enable', { ...o, method: 'POST', body: { code } });
export const opsOverview = () => apiFetch('/ops/overview', o);
export const opsAccounts = (params) => apiFetch(`/ops/accounts${q(params)}`, o);
export const opsAccount = (id) => apiFetch(`/ops/accounts/${encodeURIComponent(id)}`, o);
export const opsSuspend = (id, reason) => apiFetch(`/ops/accounts/${encodeURIComponent(id)}/suspend`, { ...o, method: 'POST', body: { reason } });
export const opsReinstate = (id, reason) => apiFetch(`/ops/accounts/${encodeURIComponent(id)}/reinstate`, { ...o, method: 'POST', body: { reason } });
export const opsExtendTrial = (id, days, reason, { reviewedEnd, trialVersion }) => apiFetch(`/ops/accounts/${encodeURIComponent(id)}/extend-trial`, { ...o, method: 'POST', body: { days, reason, reviewedEnd, trialVersion } });
export const opsGrantPlan = (id, body) => apiFetch(`/billing/accounts/${encodeURIComponent(id)}/subscription`, { ...o, method: 'POST', body });
export const opsCustomerLimits = (id) => apiFetch(`/ops/accounts/${encodeURIComponent(id)}/limits`, o);
export const opsSetCustomerLimits = (id, body) => apiFetch(`/ops/accounts/${encodeURIComponent(id)}/limits`, { ...o, method: 'POST', body });
export const opsSetCustomerFeature = (id, key, state, reason) =>
  apiFetch(`/ops/accounts/${encodeURIComponent(id)}/features/${encodeURIComponent(key)}`, { ...o, method: 'POST', body: { state, reason } });
/* Offers, custom plans and subscription deals (server: routes/opsDeals.ts). */
const enc = encodeURIComponent;
export const opsOffers = () => apiFetch('/ops/offers', o);
export const opsOfferSave = (id, body) => apiFetch(id ? `/ops/offers/${enc(id)}` : '/ops/offers', { ...o, method: id ? 'PATCH' : 'POST', body });
export const opsOfferStep = (id, step, reason) => apiFetch(`/ops/offers/${enc(id)}/${step}`, { ...o, method: 'POST', body: { reason } });
export const opsCustomPlans = (accountId) => apiFetch(`/ops/custom-plans${q({ accountId })}`, o);
export const opsCustomPlanSave = (id, body) => apiFetch(id ? `/ops/custom-plans/${enc(id)}` : '/ops/custom-plans', { ...o, method: id ? 'PATCH' : 'POST', body });
export const opsCustomPlanArchive = (id) => apiFetch(`/ops/custom-plans/${enc(id)}/archive`, { ...o, method: 'POST', body: {} });
export const opsDealOptions = (id) => apiFetch(`/ops/accounts/${enc(id)}/deal-options`, o);
export const opsDealQuote = (id, body) => apiFetch(`/ops/accounts/${enc(id)}/deal/quote`, { ...o, method: 'POST', body });
export const opsDealCheck = (id, startsOn) => apiFetch(`/ops/accounts/${enc(id)}/deal/check${q({ startsOn })}`, o);
export const opsSetDeal = (id, body) => apiFetch(`/ops/accounts/${enc(id)}/deal`, { ...o, method: 'POST', body });
export const opsFollowUps = params => apiFetch('/ops/invoicing/follow-ups' + q(params), o);
export const opsSaveFollowUp = (id, body) => apiFetch('/ops/invoicing/follow-ups/' + encodeURIComponent(id), { ...o, method: 'POST', body });
export const opsSubscriptions = (params) => apiFetch(`/ops/subscriptions${q(params)}`, o);
/* Two-person approval (server: routes/opsApprovals.ts). */
export const opsApprovals = (status, page, id) => apiFetch(`/ops/approvals${q({ status, page, id })}`, o);
export const opsApprovalStep = (id, step, note) => apiFetch(`/ops/approvals/${enc(id)}/${step}`, { ...o, method: 'POST', body: note ? { note } : {} });
export const opsApprovalLimit = (discountPercent, reason) => apiFetch('/ops/approvals/settings', { ...o, method: 'PUT', body: { discountPercent, reason } });
export const opsAudit = (params) => apiFetch(`/ops/audit${q(params)}`, o);
export const opsOperators = () => apiFetch('/ops/operators', o);
export const opsAddOperator = (body) => apiFetch('/ops/operators', { ...o, method: 'POST', body });
export const opsChangeOperator = (userId, body) => apiFetch(`/ops/operators/${encodeURIComponent(userId)}`, { ...o, method: 'PATCH', body });
/* Demo requests from clor.in (server: routes/demoRequests.ts). */
export const opsDemoPricing = () => apiFetch('/ops/demo-pricing', o);
export const opsDemoQuote = (body) => apiFetch('/ops/demo-pricing/quote', { ...o, method: 'POST', body });
// A lost response can follow a committed change. A conflict also invalidates
// the review. Only read the request here, never replay a write.
export const needsQuoteCheck = e => !e?.status || [408, 409].includes(e.status) || e.status >= 500;

export const opsSaveDemoQuote = (id, body) => apiFetch(`/ops/demo-pricing/requests/${enc(id)}`, { ...o, method: 'POST', body });
export const opsLinkDemoTrial = (id, body) => apiFetch(`/ops/demo-requests/${enc(id)}/link-trial`, { ...o, method: 'POST', body });
export const opsDemoViews = () => apiFetch('/ops/demo-requests/views', o);
export const opsSaveDemoViews = body => apiFetch('/ops/demo-requests/views', { ...o, method: 'PUT', body });
export const opsDemoRequests = (params) => apiFetch(`/ops/demo-requests${q(params)}`, o);
export const opsExportDemos = body => apiFetch('/ops/demo-requests/export', { ...o, method: 'POST', body });
export const opsFindLeads = (body) => apiFetch('/ops/demo-requests/find', { ...o, method: 'POST', body });
export const opsAddLead = (body) => apiFetch('/ops/demo-requests', { ...o, method: 'POST', body });
export const opsGoogleCalendar = (id, body) => apiFetch('/ops/demo-requests/' + encodeURIComponent(id) + '/google-calendar', { ...o, method: 'POST', body });
export const opsDemoTeam = () => apiFetch('/ops/demo-requests/team', o);
export const opsClientSetup = id => apiFetch(`/ops/demo-requests/${encodeURIComponent(id)}/setup`, o);
export const opsDemoRequest = (id) => apiFetch(`/ops/demo-requests/${encodeURIComponent(id)}`, o);
export const opsSetDemoStatus = (id, body) => apiFetch(`/ops/demo-requests/${encodeURIComponent(id)}`, { ...o, method: 'PATCH', body });
export const opsRecordDemoCallback = (id, body) => apiFetch(`/ops/demo-requests/${encodeURIComponent(id)}/callback`, { ...o, method: 'POST', body });
export const opsCreateDemoAccount = (id, body) => apiFetch(`/ops/demo-requests/${encodeURIComponent(id)}/create-account`, { ...o, method: 'POST', body });
/* Pricing and Settings, Tax (server: routes/pricing.ts). */
export const opsPricing = () => apiFetch('/ops/pricing', o);
export const opsPriceBook = (id) => apiFetch(`/ops/pricing/books/${encodeURIComponent(id)}`, o);
export const opsSamplePlans = () => apiFetch('/ops/pricing/sample', o);
export const opsPricePreview = (body) => apiFetch('/ops/pricing/preview', { ...o, method: 'POST', body });
export const opsNewPriceBook = (body) => apiFetch('/ops/pricing/books', { ...o, method: 'POST', body });
export const opsSavePriceBook = (id, body) => apiFetch(`/ops/pricing/books/${encodeURIComponent(id)}`, { ...o, method: 'PATCH', body });
export const opsPublishPriceBook = (id) => apiFetch(`/ops/pricing/books/${encodeURIComponent(id)}/publish`, { ...o, method: 'POST', body: {} });
export const opsArchivePriceBook = (id) => apiFetch(`/ops/pricing/books/${encodeURIComponent(id)}/archive`, { ...o, method: 'POST', body: {} });
export const opsRollBackPriceBook = (id) => apiFetch(`/ops/pricing/books/${encodeURIComponent(id)}/roll-back`, { ...o, method: 'POST', body: {} });
export const opsTax = () => apiFetch('/ops/settings/tax', o);
export const opsSaveTax = (body) => apiFetch('/ops/settings/tax', { ...o, method: 'PUT', body });

/* Payments (server: routes/opsPayments.ts). */
const prov = (code) => `/ops/payments/providers/${encodeURIComponent(code)}`;
export const opsPayments = () => apiFetch('/ops/payments', o);
export const opsSaveProvider = (code, body) => apiFetch(prov(code), { ...o, method: 'PUT', body });
export const opsProviderMode = (code, mode, confirm) => apiFetch(`${prov(code)}/mode`, { ...o, method: 'POST', body: { mode, confirm } });
export const opsActivateProvider = (code) => apiFetch(`${prov(code)}/activate`, { ...o, method: 'POST', body: {} });
export const opsTestProvider = (code) => apiFetch(`${prov(code)}/test`, { ...o, method: 'POST', body: {} });
export const opsPaymentEvents = (params) => apiFetch(`/ops/payments/events${q(params)}`, o);
export const opsReviewPayment = (id, body) => apiFetch(`/ops/payments/events/${encodeURIComponent(id)}/review`, { ...o, method: 'POST', body });
export const opsRetryPaymentEvent = (id) => apiFetch(`/ops/payments/events/${encodeURIComponent(id)}/retry`, { ...o, method: 'POST', body: {} });
export const opsPaymentAccounts = (text) => apiFetch(`/ops/payments/accounts${q({ q: text })}`, o);
export const opsRecordPayment = (body) => apiFetch('/ops/payments/manual', { ...o, method: 'POST', body });
/* The request's Explore link (server: routes/demoRequests.ts, services/explore.ts). */
export const opsResendExplore = (id) => apiFetch(`/ops/demo-requests/${encodeURIComponent(id)}/explore/resend`, { ...o, method: 'POST' });
export const opsEndExplore = (id) => apiFetch(`/ops/demo-requests/${encodeURIComponent(id)}/explore/end`, { ...o, method: 'POST' });
/* Explore on the console: the sample company and every link (server: routes/opsExplore.ts). */
export const opsSampleCompany = () => apiFetch('/ops/explore/sample', o);
export const opsBuildSample = (force = false) => apiFetch('/ops/explore/sample/build', { ...o, method: 'POST', body: { force } });
export const opsExplorePasses = (params) => apiFetch(`/ops/explore/passes${q(params)}`, o);
export const opsResendPass = (id) => apiFetch(`/ops/explore/passes/${encodeURIComponent(id)}/resend`, { ...o, method: 'POST' });
export const opsEndPass = (id) => apiFetch(`/ops/explore/passes/${encodeURIComponent(id)}/end`, { ...o, method: 'POST' });
/* Trials (server: routes/signup.ts): free trials started from clor.in, pending and made. Trial accounts themselves come from opsAccounts({ status: 'trialing' }). */
export const opsSignups = (params) => apiFetch(`/ops/signups${q(params)}`, o);
export const opsResendSignup = (id, reviewedAt) => apiFetch(`/ops/signups/${encodeURIComponent(id)}/resend`, { ...o, method: 'POST', body: { reviewedAt } });
/* One page per customer (server: routes/opsCustomers.ts). */
const acct = (id) => `/ops/accounts/${encodeURIComponent(id)}`;
export const opsChangeApps = (id, apps, reason) => apiFetch(`${acct(id)}/apps`, { ...o, method: 'POST', body: { apps, reason } });
export const opsCancelSubscription = (id, reason, reviewedAt) => apiFetch(`${acct(id)}/cancel`, { ...o, method: 'POST', body: { reason, reviewedAt } });
export const opsReopenSubscription = (id, reason, reviewedAt) => apiFetch(`${acct(id)}/reopen`, { ...o, method: 'POST', body: { reason, reviewedAt } });
export const opsCustomerPayments = (id) => apiFetch(`${acct(id)}/payments`, o);
export const opsCustomerRequests = (id) => apiFetch(`${acct(id)}/requests`, o);
export const opsCustomerUsers = (id) => apiFetch(`${acct(id)}/users`, o);
export const opsCustomerActivity = (id, before) => apiFetch(`${acct(id)}/activity${before ? `?before=${encodeURIComponent(before)}` : ''}`, o);
export const opsSendResetLink = (id, userId, reason) => apiFetch(`${acct(id)}/users/${encodeURIComponent(userId)}/reset-link`, { ...o, method: 'POST', body: { reason } });
export const opsSignOutEverywhere = (id, userId, reason) => apiFetch(`${acct(id)}/users/${encodeURIComponent(userId)}/sign-out`, { ...o, method: 'POST', body: { reason } });
export const opsResendInvitation = (id, invitationId, reason, reviewedSendCount) => apiFetch(`${acct(id)}/invitations/${encodeURIComponent(invitationId)}/resend`, { ...o, method: 'POST', body: { reason, reviewedSendCount } });
export const opsUnlockUser = (id, userId, reason) => apiFetch(`${acct(id)}/users/${encodeURIComponent(userId)}/unlock`, { ...o, method: 'POST', body: { reason } });
export const opsResetAuthenticator = (id, userId, reason) => apiFetch(`${acct(id)}/users/${encodeURIComponent(userId)}/reset-authenticator`, { ...o, method: 'POST', body: { reason } });
export const opsRetryEmails = (id, reason, review) => apiFetch(`${acct(id)}/emails/retry`, { ...o, method: 'POST', body: { reason, review } });
export const opsCustomerConnections = (id) => apiFetch(`${acct(id)}/connections`, o);
/* Jobs & workers, the search box and the request-ID lookup (server: routes/opsHealth.ts). */
export const opsHealth = () => apiFetch('/ops/health', o);
export const opsPlatformChecks = () => apiFetch('/ops/platform-checks', o);
export const opsRunPlatformChecks = () => apiFetch('/ops/platform-checks', { ...o, method: 'POST', body: {} });
export const opsBooksCheck = () => apiFetch('/ops/books-check', o);
export const opsParkedEvents = () => apiFetch('/ops/events/parked', o);
export const opsRetryEvent = (id) => apiFetch(`/ops/events/${encodeURIComponent(id)}/retry`, { ...o, method: 'POST', body: {} });
export const opsBrokenConnections = (view) => apiFetch(`/ops/connections/broken${q({ view })}`, o);
export const opsSearch = (q) => apiFetch(`/ops/search?q=${encodeURIComponent(q)}`, o);
export const opsRequestLookup = (id) => apiFetch(`/ops/request-lookup?id=${encodeURIComponent(id)}`, o);
/* Home, the audit log and staff (server: routes/ops.ts). */
export const opsWork = params => apiFetch(`/ops/my-work${q(params)}`, o);
const requestHome = () => apiFetch('/ops/home', o);
// Home and the navigation mount together. Only share an unfinished request
// from this exact staff check. A mutation or explicit retry always reads anew.
export const opsHome = (staff) => staff ? shareWhile(staff, requestHome) : requestHome();
export const opsMarkQueue = (key, kind) => apiFetch('/ops/home/marks', { ...o, method: 'POST', body: { key, kind } });
export const opsUnmarkQueue = (key, kind) => apiFetch('/ops/home/marks', { ...o, method: 'DELETE', body: { key, kind } });
/* The handover note for the next shift (round 55). */
export const opsHandover = () => apiFetch('/ops/handover', o);
export const opsWriteHandover = (body) => apiFetch('/ops/handover', { ...o, method: 'POST', body: { body } });
export const opsAuditFilters = () => apiFetch('/ops/audit/filters', o);
export const opsAuditExportUrl = (params) => `/ops/audit/export${q(params)}`;
export const opsAuditExport = (params) => apiFetch(opsAuditExportUrl(params), { ...o, asText: true });
export const opsRemoveOperator = (userId, reason) => apiFetch(`/ops/operators/${encodeURIComponent(userId)}`, { ...o, method: 'DELETE', body: { reason } });
export const opsWithdrawInvite = (id, reason) => apiFetch(`/ops/operators/invites/${encodeURIComponent(id)}`, { ...o, method: 'DELETE', body: { reason } });
/* Email (server: routes/opsEmail.ts). */
export const opsEmailSenders = () => apiFetch('/ops/email/senders', o);
export const opsSaveSender = (purpose, body) => apiFetch(`/ops/email/senders/${encodeURIComponent(purpose)}`, { ...o, method: 'PUT', body });
export const opsTestSender = (purpose, to) => apiFetch(`/ops/email/senders/${encodeURIComponent(purpose)}/test`, { ...o, method: 'POST', body: to ? { to } : {} });
export const opsEmailTemplates = () => apiFetch('/ops/email/templates', o);
export const opsSaveTemplate = (key, body) => apiFetch(`/ops/email/templates/${encodeURIComponent(key)}`, { ...o, method: 'PUT', body });
export const opsResetTemplate = (key, reason) => apiFetch(`/ops/email/templates/${encodeURIComponent(key)}`, { ...o, method: 'DELETE', body: { reason } });
export const opsPreviewTemplate = (key, body) => apiFetch(`/ops/email/templates/${encodeURIComponent(key)}/preview`, { ...o, method: 'POST', body });
export const opsTestTemplate = (key, to) => apiFetch(`/ops/email/templates/${encodeURIComponent(key)}/test`, { ...o, method: 'POST', body: to ? { to } : {} });
export const opsEmailLog = (params) => apiFetch(`/ops/email/log${q(params)}`, o);
export const opsResendEmail = (id, reason) => apiFetch(`/ops/email/log/${encodeURIComponent(id)}/resend`, { ...o, method: 'POST', body: { reason } });
/* The app catalogue (server: routes/opsCatalogue.ts). */
export const opsApps = () => apiFetch('/ops/apps', o);
export const opsSaveApp = (code, body) => apiFetch(`/ops/apps/${encodeURIComponent(code)}`, { ...o, method: 'PUT', body });
/* CLOR's invoices to customers, and Invoice settings with the CLOR Books connector (server: routes/opsInvoices.ts). */
export const opsCredits = (accountId) => apiFetch('/ops/credits/' + enc(accountId), o);
export const opsAdjustCredits = (accountId, body) => apiFetch('/ops/credits/' + enc(accountId), { ...o, method: 'POST', body });
export const opsIssueInvoiceWithCredits = (id, creditTotal, review) => apiFetch('/ops/invoices/' + enc(id) + '/issue', { ...o, method: 'POST', body: { creditTotal, review } });
export const opsInvoices = (params) => apiFetch(`/ops/invoices${q(params)}`, o);
export const opsInvoice = (id) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}`, o);
export const opsInvoiceStart = (accountId) => apiFetch(`/ops/invoices/start${q({ accountId })}`, o);
export const opsNewInvoice = (body) => apiFetch('/ops/invoices', { ...o, method: 'POST', body });
export const opsSaveInvoice = (id, body) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}`, { ...o, method: 'PATCH', body });
export const opsDiscardInvoice = (id, reviewedAt) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}${q({ reviewedAt })}`, { ...o, method: 'DELETE' });
/* `email` is always sent, true or false: the server emails the customer only when it is exactly true. */
export const opsIssueInvoice = (id, email, review) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/issue`, { ...o, method: 'POST', body: { email: email === true, review } });
export const opsSendInvoiceAgain = (id, expectedEmail) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/send`, { ...o, method: 'POST', body: { expectedEmail } });
export const opsRemindInvoice = (id, expectedEmail) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/remind`, { ...o, method: 'POST', body: { expectedEmail } });
export const opsInvoiceSends = (id) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/sends`, o);
export const opsInvoiceReminders = (id, off) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/reminders`, { ...o, method: 'POST', body: { off: off === true } });
export const opsMarkInvoicePaid = (id, body) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/mark-paid`, { ...o, method: 'POST', body });
export const opsVoidInvoice = (id, reason) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/void`, { ...o, method: 'POST', body: { reason } });
export const opsSendInvoiceToBooks = (id) => apiFetch(`/ops/invoices/${encodeURIComponent(id)}/books`, { ...o, method: 'POST', body: {} });
export const opsInvoicing = () => apiFetch('/ops/invoicing', o);
export const opsSaveInvoicing = (body) => apiFetch('/ops/invoicing', { ...o, method: 'PUT', body });
export const opsBooksChoices = (search) => apiFetch(`/ops/invoicing/books/choices${q({ q: search })}`, o);
export const opsSaveBooksLink = (body) => apiFetch('/ops/invoicing/books', { ...o, method: 'PUT', body });
export const opsTestBooks = () => apiFetch('/ops/invoicing/books/test', { ...o, method: 'POST', body: {} });
export const opsSaveSelfServe = (body) => apiFetch('/ops/self-serve', { ...o, method: 'PUT', body });
export const opsSeatChanges = (accountId) => apiFetch(`/ops/accounts/${encodeURIComponent(accountId)}/seat-changes`, o);
export const opsTakeBackSeats = (id, reason) => apiFetch(`/ops/seat-changes/${encodeURIComponent(id)}/cancel`, { ...o, method: 'POST', body: { reason } });
export const opsEndAddOn = (id, reason) => apiFetch(`/ops/add-ons/${encodeURIComponent(id)}/end`, { ...o, method: 'POST', body: { reason } });
export const opsRenewals = (page = 0) => apiFetch(`/ops/invoicing/renewals${q({ page })}`, o);
export const opsRunRenewals = (reviewed) => apiFetch('/ops/invoicing/renewals/run', { ...o, method: 'POST', body: { reviewed } });

/* Customer tickets (Ops plan P1; server: routes/opsTickets.ts). */
export const opsTickets = (params) => apiFetch(`/ops/tickets${q(params)}`, o);
export const opsOpenTicket = (body) => apiFetch('/ops/tickets', { ...o, method: 'POST', body }).then((r) => r.ticket);
export const opsTicketScreenshot = id => apiFetch(`/ops/tickets/${encodeURIComponent(id)}/screenshot`, o);
export const opsTicket = (id) => apiFetch(`/ops/tickets/${encodeURIComponent(id)}`, o).then((r) => r?.ticket);
export const opsSupportDraft = (id, body, runId) => apiFetch('/ops/tickets/' + enc(id) + '/ai-draft' + (runId ? '/' + enc(runId) : ''), { ...o, method: 'POST', body });
export const opsTicketReply = (id, body) => apiFetch(`/ops/tickets/${encodeURIComponent(id)}/reply`, { ...o, method: 'POST', body });
export const opsReportTicket = (id, body) => apiFetch(`/ops/tickets/${encodeURIComponent(id)}/engineering`, { ...o, method: 'POST', body });
const ticketPlanPath = id => '/ops/tickets/' + encodeURIComponent(id) + '/follow-up';
export const opsTicketOwners = id => apiFetch(ticketPlanPath(id), o);
export const opsPlanTicket = (id, body) => apiFetch(ticketPlanPath(id), { ...o, method: 'PUT', body });
export const opsTicketChange = (id, body) => apiFetch(`/ops/tickets/${encodeURIComponent(id)}`, { ...o, method: 'PATCH', body }).then((r) => r?.ticket);

/* Alerts (Ops plan P1; server: routes/opsHealth.ts). */
export const opsSaveAlertRules = (body) => apiFetch('/ops/alerts/rules', { ...o, method: 'PUT', body });
export const opsPreviewStaffCheck = body => apiFetch('/ops/alerts/checks/preview', { ...o, method: 'POST', body });
export const opsPublishStaffCheck = body => apiFetch('/ops/alerts/checks', { ...o, method: 'PUT', body });
export const opsRetryStaffCheck = body => apiFetch('/ops/alerts/checks/retry', { ...o, method: 'POST', body });
export const opsAlerts = params => apiFetch(`/ops/alerts${q(params)}`, o);
export const opsAcknowledgeAlert = (id) => apiFetch(`/ops/alerts/${encodeURIComponent(id)}/acknowledge`, { ...o, method: 'POST', body: {} });

/* Announcements (Ops plan P1; server: routes/opsAnnouncements.ts). */
export const opsAnnouncements = () => apiFetch('/ops/announcements', o);
const ann = (id) => `/ops/announcements/${encodeURIComponent(id)}`;
export const opsAnnouncementSave = (id, body) => (id ? apiFetch(ann(id), { ...o, method: 'PATCH', body }) : apiFetch('/ops/announcements', { ...o, method: 'POST', body }));
export const opsAnnouncementPublish = (id, reason) => apiFetch(`${ann(id)}/publish`, { ...o, method: 'POST', body: { reason } });
export const opsAnnouncementEnd = (id, reason) => apiFetch(`${ann(id)}/end`, { ...o, method: 'POST', body: { reason } });
export const opsAnnouncementDelete = (id, reason) => apiFetch(ann(id), { ...o, method: 'DELETE', body: { reason } });

/* Support grants (docs/workspace/SUPPORT_GRANTS.md): ask a customer to let you look; the customer answers in Workspace. */
export const opsSupportGrants = (accountId) => apiFetch(`/ops/accounts/${encodeURIComponent(accountId)}/support-grants`, o);
export const opsAskSupportGrant = (accountId, body) => apiFetch(`/ops/accounts/${encodeURIComponent(accountId)}/support-grants`, { ...o, method: 'POST', body });
export const opsEndSupportGrant = (id) => apiFetch(`/ops/support-grants/${encodeURIComponent(id)}/end`, { ...o, method: 'POST', body: {} });
/* Notes and tags on a customer (server: routes/opsNotes.ts). */
export const opsNotes = (id) => apiFetch(`/ops/accounts/${enc(id)}/notes`, o);
export const opsAddNote = (id, body) => apiFetch(`/ops/accounts/${enc(id)}/notes`, { ...o, method: 'POST', body });
export const opsChangeNote = (id, noteId, body) => apiFetch(`/ops/accounts/${enc(id)}/notes/${enc(noteId)}`, { ...o, method: 'PATCH', body });
export const opsRemoveNote = (id, noteId) => apiFetch(`/ops/accounts/${enc(id)}/notes/${enc(noteId)}`, { ...o, method: 'DELETE' });
export const opsAddTag = (id, tag) => apiFetch(`/ops/accounts/${enc(id)}/tags`, { ...o, method: 'POST', body: { tag } });
export const opsRemoveTag = (id, tag) => apiFetch(`/ops/accounts/${enc(id)}/tags/${enc(tag)}`, { ...o, method: 'DELETE' });
export const opsTags = () => apiFetch('/ops/tags', o);
/* Status page posts (server: routes/opsStatus.ts). */
export const opsStatusPosts = () => apiFetch('/ops/status-incidents', o);
export const opsPostStatus = (body) => apiFetch('/ops/status-incidents', { ...o, method: 'POST', body });
export const opsUpdateStatus = (id, body) => apiFetch(`/ops/status-incidents/${enc(id)}/updates`, { ...o, method: 'POST', body });
export const opsAssignStatus = (id, body) => apiFetch(`/ops/status-incidents/${enc(id)}`, { ...o, method: 'PATCH', body });
export const opsRemoveStatus = (id) => apiFetch(`/ops/status-incidents/${enc(id)}`, { ...o, method: 'DELETE' });
/* Saved replies (server: routes/opsSavedReplies.ts). */
export const opsSavedReplies = (ticket) => apiFetch(`/ops/saved-replies${q({ ticket })}`, o);
export const opsSaveSavedReply = (id, body) => apiFetch(id ? `/ops/saved-replies/${enc(id)}` : '/ops/saved-replies', { ...o, method: id ? 'PATCH' : 'POST', body });
export const opsRemoveSavedReply = (id) => apiFetch(`/ops/saved-replies/${enc(id)}`, { ...o, method: 'DELETE' });
/* Insights and switches (server: routes/opsInsights.ts). */
export const opsInsights = (params) => apiFetch('/ops/insights' + q(params), o);
const communications = '/ops/communications';
const callsPath = ticket => communications + '/tickets/' + enc(ticket) + '/calls';
export const opsChannelStatus = () => apiFetch(communications + '/status', o);
export const opsInbox = () => apiFetch(communications + '/whatsapp', o);
export const opsMessage = (id, action, body = {}) => apiFetch(communications + '/whatsapp/' + enc(id) + '/' + enc(action), { ...o, method: 'POST', body });
export const opsTranscribeCall = (ticket, body) => apiFetch(callsPath(ticket) + '/transcribe', { ...o, method: 'POST', body });
export const opsCalls = ticket => apiFetch(callsPath(ticket), o);
export const opsAttachCall = (ticket, body) => apiFetch(callsPath(ticket), { ...o, method: 'POST', body });
export const opsAccessCall = (ticket, id, remove) => apiFetch(callsPath(ticket) + '/' + enc(id) + (remove ? '' : '/replay'), { ...o, method: remove ? 'DELETE' : 'POST', body: {} });

export const opsEnquiries = (kind, page) => apiFetch('/ops/assistants/enquiries' + q({ kind, page }), o);
export const opsAssistantPricing = () => apiFetch('/ops/assistants/pricing', o);
export const opsAgents = () => apiFetch('/ops/assistants/agents', o);
export const opsSaveAgent = body => apiFetch('/ops/assistants/agents', { ...o, method: 'POST', body });
export const opsAssignChecks = (id, body) => apiFetch('/ops/assistants/agents/' + enc(id) + '/checks', { ...o, method: 'POST', body });
export const opsAgentFollowUp = (id, body) => apiFetch('/ops/assistants/agents/' + enc(id) + '/follow-ups', { ...o, method: 'POST', body });
export const opsAgentReport = id => apiFetch('/ops/assistants/agents/' + enc(id) + '/report', o);
export const opsAssignments = () => apiFetch('/ops/assistants/assignments', o);
export const opsAssignmentCommand = body => apiFetch('/ops/assistants/assignments', { ...o, method: 'POST', body });
export const opsAiUsage = days => apiFetch('/ops/assistants/usage' + q({ days }), o);
export const opsAiHealth = () => apiFetch('/ops/assistants/health', o);
export const opsAiCosts = body => apiFetch('/ops/assistants/costs', { ...o, method: 'PUT', body });
export const opsAssistants = () => apiFetch('/ops/assistants', o);
export const opsMarketingCalendar = () => apiFetch('/ops/assistants/marketing/calendar', o);
export const opsReviewMarketing = body => apiFetch('/ops/assistants/marketing/review', { ...o, method: 'POST', body });
export const opsMarketingReport = days => apiFetch('/ops/assistants/marketing' + q({ days }), o);
export const opsCustomerHistory = body => apiFetch('/ops/assistants/customer-history', { ...o, method: 'POST', body });
export const opsCalendarCheck = () => apiFetch('/ops/assistants/calendar-check', { ...o, method: 'POST', body: {} });
export const opsDemoAgenda = day => apiFetch('/ops/assistants/demo-agenda' + q({ day }), o);
export const opsReportPlan = signals => apiFetch('/ops/assistants/report-plan', { ...o, method: 'POST', body: { signals } });
export const opsTestModel = () => apiFetch('/ops/assistants/test-model', { ...o, method: 'POST', body: {} });
export async function opsPreviewDraft(body, central = false) {
  if (central) return apiFetch('/ops/assistants/preview', { ...o, method: 'POST', body });
  const { question, readiness, reason } = await deviceQuestion(() => apiFetch('/ops/assistants/draft-guide', { ...o, method: 'POST', body }));
  const draft = await apiFetch('/ops/assistants/preview', {
    ...o, method: 'POST', body: question ? { ...body, deviceQuestion: question } : body,
  });
  // Keep diagnostics client-side. Only the server can confirm the wording source.
  if (!draft?.source) return draft;
  return { ...draft, device: { readiness, reason: draft.source === 'on-device' ? null : reason || 'not-used' } };
}
export const opsReviewDraft = (id, body) => apiFetch('/ops/assistants/' + enc(id) + '/review', { ...o, method: 'POST', body });
export const opsDraftSettings = (accountId, orgId, body) =>
  apiFetch('/ops/accounts/' + enc(accountId) + '/companies/' + enc(orgId) + '/support-drafts', body ? { ...o, method: 'PUT', body } : o);
export const opsDraftActivity = () => apiFetch('/ops/insights/ai-workspace', o);
export const opsSwitches = () => apiFetch('/ops/switches', o);
export const opsSetSwitch = (name, body) => apiFetch(`/ops/switches/${enc(name)}`, { ...o, method: 'PUT', body });
/* Every support grant the signed-in operator has asked for, across accounts: the console's Access requests page. */
export const opsMySupportGrants = () => apiFetch('/ops/support-grants', o);

/* Lists across every account, and an account's seats and denials (server: routes/opsLists.ts). Read-only. */
export const opsOrganisations = (params) => apiFetch(`/ops/organisations${q(params)}`, o);
export const opsUsers = (params) => apiFetch(`/ops/users${q(params)}`, o);
export const opsDenials = (params) => apiFetch(`/ops/denials${q(params)}`, o);
export const opsFeatureSwitches = (params) => apiFetch(`/ops/feature-switches${q(params)}`, o);
export const opsAccountEntitlements = (id) => apiFetch(`/ops/accounts/${encodeURIComponent(id)}/entitlements`, o);
/* Settings, Text messages: CLOR's SMS sender for sign-in codes (server: routes/pricing.ts). The key is never sent back. */
export const opsSms = () => apiFetch('/ops/settings/sms', o);
export const opsSaveSms = (body) => apiFetch('/ops/settings/sms', { ...o, method: 'PUT', body });
export const opsTestSms = (phone) => apiFetch('/ops/settings/sms/test', { ...o, method: 'POST', body: { phone } });
/* Round 67: TDS certificates, proformas, CLOR's vendor documents (routes/opsInvoices.ts) and the breach record (routes/opsBreaches.ts). */
export const opsTdsDue = () => apiFetch('/ops/invoicing/tds-due', o);
export const opsTdsCertificate = (id, receivedOn) => apiFetch(`/ops/invoices/${enc(id)}/tds-certificate`, { ...o, method: 'POST', body: { receivedOn: receivedOn || null } });
export const opsProformas = () => apiFetch('/ops/invoicing/proformas', o);
export const opsProformaToInvoice = (id) => apiFetch(`/ops/invoicing/proformas/${enc(id)}/invoice`, { ...o, method: 'POST', body: {} });
export const opsVendorDocuments = () => apiFetch('/ops/invoicing/vendor-documents', o);
export const opsAddVendorDocument = (body) => apiFetch('/ops/invoicing/vendor-documents', { ...o, method: 'POST', body });
export const opsRemoveVendorDocument = (id) => apiFetch(`/ops/invoicing/vendor-documents/${enc(id)}`, { ...o, method: 'DELETE' });
export const opsVendorDocumentFile = (id) => apiFetch(`/ops/invoicing/vendor-documents/${enc(id)}/file`, o);
export const opsBreaches = () => apiFetch('/ops/breaches', o);
export const opsRecordBreach = (body) => apiFetch('/ops/breaches', { ...o, method: 'POST', body });
export const opsNotifyBreach = (id) => apiFetch(`/ops/breaches/${enc(id)}/notify`, { ...o, method: 'POST', body: {} });
