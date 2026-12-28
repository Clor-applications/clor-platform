// Reject development defaults and the checked-in test values without printing credentials.
const examples = new Set([
  'change-me', "dev-secret", 'ci-test-secret', 'test-secret-do-not-use-in-production',
  'e2e-local-jwt-secret-not-for-any-real-use-000000', Buffer.alloc(32, 7).toString('base64'),
]);

export function assertProductionSecrets(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV?.trim().toLowerCase() !== 'production') return;
  const required = ['JWT_SECRET', 'MAIL_SECRET_KEY'];
  const invalid = required.filter(name => {
    const value = env[name]?.trim();
    return !value || examples.has(value);
  });
  if (invalid.length) throw new Error('Missing or example production secrets: ' + invalid.join(', '));
  if (env.JWT_SECRET!.trim() === env.MAIL_SECRET_KEY!.trim()) {
    throw new Error('JWT_SECRET and MAIL_SECRET_KEY must be different in production.');
  }
}
