import { apiFetch } from './http';
import { orgId as contextOrgId } from './context';

/**
 * The platform's own API: who you are, and which companies you belong to.
 *
 * Separate from every app's client because it is the one set of calls no app
 * may make. An application asks the platform for the company it is running
 * for; it never signs anybody in, and it never changes which companies exist.
 *
 * `skipAuth` on sign-in and sign-up is not a convenience: a stale token in the
 * browser must not travel with a request whose whole purpose is to establish
 * which session this is.
 */

export const login = ({ email, password }) =>
  apiFetch('/auth/login', { method: 'POST', body: { email, password }, skipAuth: true });

/* A sign-in refused for an unconfirmed address carries a short token that asks for a new link (#4). */
export const resendVerificationForSignIn = (challenge) =>
  apiFetch('/auth/resend-verification/sign-in', { method: 'POST', body: { challenge }, skipAuth: true });

/* The second step for someone with an authenticator: the challenge /auth/login returned, and a code. */
export const loginTwoFactor = ({ challenge, code }) =>
  apiFetch('/auth/login/two-factor', { method: 'POST', body: { challenge, code }, skipAuth: true });

/* Text a sign-in code to the number this person turned on; needs the challenge, so only after a right password. */
export const loginTwoFactorSms = (challenge) =>
  apiFetch('/auth/login/two-factor/sms', { method: 'POST', body: { challenge }, skipAuth: true });

/* The server calls it `name`; sending `fullName` was a silent 400. */
export const signup = ({ email, password, fullName, noticeVersion }) =>
  apiFetch('/auth/signup', {
    method: 'POST',
    body: { email, password, name: fullName, ...(noticeVersion ? { noticeVersion } : {}) },
    skipAuth: true,
  });

/** The first company of a new account: name, state, and a chart of accounts. */
export const setupCompany = (payload) =>
  apiFetch('/auth/setup-company', { method: 'POST', body: payload, skipBranchHeader: true, skipWarehouseHeader: true });

/* U4: the setup areas a new company can take from the sample, and where a company started from (R10). */
export const companySetupAreas = () =>
  apiFetch('/company-setup/areas', { skipBranchHeader: true, skipWarehouseHeader: true });

export const companyStart = (orgId) =>
  apiFetch(`/orgs/${encodeURIComponent(orgId)}/start`, { skipBranchHeader: true, skipWarehouseHeader: true });

/*
 * The three calls behind the links in Clor's emails. All public: the person
 * following a reset link is by definition not signed in, and a stale token in
 * this browser must not ride along with them.
 */
export const forgotPassword = (email, app) =>
  apiFetch('/auth/forgot-password', { method: 'POST', body: app === 'accounting' ? { email, app } : { email }, skipAuth: true });

export const resetPassword = ({ token, password }) =>
  apiFetch('/auth/reset-password', { method: 'POST', body: { token, password }, skipAuth: true });

export const verifyEmail = (token) =>
  apiFetch('/auth/verify-email', { method: 'POST', body: { token }, skipAuth: true });

export const me = ({ attendanceCode } = {}) => {
  const query = attendanceCode == null ? '' : '?attendance=1' + (attendanceCode ? '&company=' + encodeURIComponent(attendanceCode) : '');
  return apiFetch('/auth/me' + query, { skipBranchHeader: true, skipWarehouseHeader: true });
};

export const logout = () => apiFetch('/auth/logout', { method: 'POST', skipAuth: true });

/** Explore: the link's token for a read-only session on the sample company (server: routes/explore.ts). */
export const exploreExchange = (token) => apiFetch('/explore/exchange', { method: 'POST', body: { token }, skipAuth: true });

/*
 * Starting a free trial from clor.in (server: routes/signup.ts). Public: the
 * visitor has no account yet, and a stale token in this browser must not go
 * with them. The confirm answers with a session, as a sign-in does.
 */
export const signupOptions = (app, plan) => {
  const query = new URLSearchParams();
  if (app) query.set('app', app);
  if (plan) query.set('plan', plan);
  return apiFetch(`/public/signup/options${query.size ? `?${query}` : ''}`, { skipAuth: true });
};
export const signupStart = ({ email, app, plan, website }) =>
  apiFetch('/public/signup/start', { method: 'POST', body: { email, ...(app ? { app } : {}), ...(plan ? { plan } : {}), ...(website ? { website } : {}) }, skipAuth: true });
export const signupPending = (token) => apiFetch(`/public/signup/pending?t=${encodeURIComponent(token)}`, { skipAuth: true });
export const signupConfirm = ({ token, ownerName, companyName, apps, state, gstin, password }) =>
  apiFetch('/public/signup/confirm', { method: 'POST', body: { token, ownerName, companyName, apps, ...(state ? { state } : {}), ...(gstin ? { gstin } : {}), ...(password ? { password } : {}) }, skipAuth: true });

/* The signed-in person's own profile. Platform data, so every app shows the
   same page: Accounting in its settings, the shell for apps that use its menu. */
export const getProfile = () =>
  apiFetch('/auth/me', { skipBranchHeader: true, skipWarehouseHeader: true });

export const updateProfile = (patch) =>
  apiFetch('/auth/me', {
    method: 'PATCH',
    body: typeof patch === 'string' ? { fullName: patch } : patch,
    skipBranchHeader: true,
    skipWarehouseHeader: true,
  });

/* Change your own password. Org-scoped because the org's password policy
   decides what is allowed; other sessions end, this one stays signed in. */
export const changePassword = (currentPassword, newPassword) =>
  apiFetch(`/orgs/${encodeURIComponent(contextOrgId())}/security/change-password`, {
    method: 'POST',
    body: { currentPassword, newPassword },
    skipWarehouseHeader: true,
  });

/** Everything held about the signed-in person, as JSON (server: GET /auth/me/export). */
export const exportMyData = () => apiFetch('/auth/me/export', { skipBranchHeader: true, skipWarehouseHeader: true });

export const resendVerification = () =>
  apiFetch('/auth/resend-verification', { method: 'POST', skipBranchHeader: true, skipWarehouseHeader: true });

/**
 * Which apps a company has.
 *
 * Two layers, like plans and feature settings. The feature flag is the
 * company's preference: it has Accounting because it keeps books, and Payroll
 * when the payroll feature is switched on. The subscription is the ceiling
 * above it: which apps the account has bought (see billingFor/visibleApps).
 * Adding an app switches the feature on — and the server refuses that with a
 * 402 when the subscription does not own the app.
 */
/*
 * The branch is passed in, not read from the context.
 *
 * The shell asks this the moment it learns which companies exist, which is one
 * render before the context it publishes has reached the transport — so the
 * first call went out with no `x-branch-id` and came back 400. It was caught,
 * the company fell back to "accounting only", and a company that had bought
 * Payroll did not see it until the page was reloaded.
 */
const tenantHeaders = (orgId, branchId) => ({
  'x-org-id': orgId,
  ...(branchId ? { 'x-branch-id': branchId } : {}),
});

export const featuresFor = (orgId, branchId) =>
  apiFetch(`/orgs/${encodeURIComponent(orgId)}/features`, {
    headers: tenantHeaders(orgId, branchId),
    skipWarehouseHeader: true,
  });

/* `extra`: said with the switch, e.g. { trigger: 'outgrown' } for simple mode (counted on the server). */
export const setFeature = (orgId, branchId, key, enabled, extra = {}) =>
  apiFetch(`/orgs/${encodeURIComponent(orgId)}/features`, {
    method: 'PUT',
    body: { ...extra, features: { [key]: enabled } },
    headers: tenantHeaders(orgId, branchId),
    skipWarehouseHeader: true,
  });

/**
 * The account's subscription, at the level of whole apps.
 *
 * `restricted: false` means no subscription has been assigned and nothing is
 * limited — every account that existed before billing. The shell treats a
 * failed call the same way, so a billing hiccup never costs a company its apps.
 */
export const billingFor = (orgId, branchId) =>
  apiFetch('/billing/subscription', {
    headers: tenantHeaders(orgId, branchId),
    skipWarehouseHeader: true,
  });

/** What a company sees: the apps it switched on, within the apps it owns. */
/* Apps that are switched on per company (appsFromFeatures); every other entitled code is a plugin. */
const FEATURE_APPS = ['accounting', 'people', 'attendance', 'payroll'];

/**
 * The company's apps: switched on and, on a restricted account, bought. Plugins
 * have no switch, so the server's usable list adds them (it counts a plugin
 * only beside an app it works with; docs/platform/PLUGINS-PLAN.md).
 */
export const visibleApps = (flagApps, billing) => {
  const apps = billing?.restricted ? flagApps.filter((a) => (billing.ownedApps || []).includes(a)) : flagApps;
  /* A lapsed company keeps reading its plugins, as it does its apps (the server refuses changes): owned counts then. */
  const codes = [...(billing?.entitledApps || []), ...(billing?.restricted ? billing.ownedApps || [] : [])];
  const plugins = [...new Set(codes)].filter((c) => !FEATURE_APPS.includes(c) && !apps.includes(c));
  return plugins.length ? [...apps, ...plugins] : apps;
};

export const APP_FEATURE = { payroll: 'payroll', people: 'people', attendance: 'attendance' };

export const appsFromFeatures = (features) => {
  const on = features && typeof features === 'object' ? features : {};
  /* Accounting is not a feature flag: a company that keeps books has it, and
     every company on the platform keeps books today. */
  const apps = ['accounting'];
  if (on.people) apps.push('people');
  if (on.attendance) apps.push('attendance');
  if (on.payroll) apps.push('payroll');
  return apps;
};
