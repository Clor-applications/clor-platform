/**
 * The address of a People page opened from an email or a shared link with no
 * sign-in: a joining form, an offer, a job to apply for, a referral, a task.
 *
 * The API draws these pages itself, so the link must name the API's own
 * address. app.clor.in serves only the web app and answers any path with it.
 * Without API_PUBLIC_URL (a local run) the web address passes /api on.
 */
export const publicPageUrl = (path: string) =>
  `${(process.env.API_PUBLIC_URL || process.env.PUBLIC_API_URL || process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '')}/api/people/${path}`;
