/* User.email is required and unique. Staff sign-ins reserve a key that cannot be an email address. */
const PREFIX = 'staff:';
export const staffUsernamePattern = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const staffLoginKey = (username: string) => PREFIX + username.toLowerCase();
export const staffUsernameOf = (identity: string | null | undefined) =>
  identity?.startsWith(PREFIX) ? identity.slice(PREFIX.length) : null;

export function publicLogin(identity: string | null) {
  const username = staffUsernameOf(identity);
  return username ? { email: null, username } : { email: identity };
}
