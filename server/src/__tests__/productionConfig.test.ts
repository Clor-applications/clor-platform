import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertProductionSecrets } from '../utils/productionSecrets.js';
import { isDevOrTest, rateLimitsDisabled } from '../utils/devMode.js';

afterEach(() => vi.unstubAllEnvs());

describe('production configuration', () => {
  const valid = { NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(48), MAIL_SECRET_KEY: 'b'.repeat(48) };
  it('requires both secrets and reports names only', () => {
    expect(() => assertProductionSecrets({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET, MAIL_SECRET_KEY/);
    expect(() => assertProductionSecrets(valid)).not.toThrow();
    expect(() => assertProductionSecrets({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => assertProductionSecrets({ NODE_ENV: 'test' })).not.toThrow();
  });

  it.each(['JWT_SECRET', 'MAIL_SECRET_KEY'])('rejects blank or sample %s', name => {
    for (const value of [undefined, ' ', 'change-me', 'dev-secret', 'ci-test-secret', 'test-secret-do-not-use-in-production']) {
      expect(() => assertProductionSecrets({ ...valid, [name]: value })).toThrow('Missing or example production secrets: ' + name);
    }
  });

  it('refuses key reuse without logging either value', () => {
    expect(() => assertProductionSecrets({ ...valid, MAIL_SECRET_KEY: ' ' + valid.JWT_SECRET }))
      .toThrow(/^JWT_SECRET and MAIL_SECRET_KEY must be different in production\.$/);
  });

  it('only explicit local modes allow bypassing rate limits, even inside a test runner', () => {
    vi.stubEnv('VITEST', 'true');
    vi.stubEnv('DISABLE_RATE_LIMIT', 'true');
    for (const mode of ['production', 'staging', undefined, '', 'dev', 'test ']) {
      vi.stubEnv('NODE_ENV', mode);
      expect(isDevOrTest()).toBe(false);
      expect(rateLimitsDisabled()).toBe(false);
    }
    for (const mode of ['development', 'test']) {
      vi.stubEnv('NODE_ENV', mode);
      vi.stubEnv('DISABLE_RATE_LIMIT', 'true');
      expect(rateLimitsDisabled()).toBe(true);
      vi.stubEnv('DISABLE_RATE_LIMIT', 'false');
      expect(rateLimitsDisabled()).toBe(false);
    }
  });
});
