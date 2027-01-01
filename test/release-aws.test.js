// @vitest-environment node
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Source the actual release script with local substitutes. Stop by the public readiness probe.
// No cloud credentials, tags, network, image build or migration are needed.
function stage(mode) {
  const script = `
    git() {
      case "$1" in
        rev-parse) echo abc1234 ;;
        log) echo example ;;
        cat-file) [[ "$CASE" != legacy* ]] ;;
        fetch|tag|status) return 0 ;;
        *) exit 93 ;;
      esac
    }
    sleep() { return 0; }
    wrangler() { exit 95; }
    curl() { exit 82; }
    npm() { exit 96; }
    docker() {
      case "$1" in info|login) return 0 ;; buildx) echo "BUILD"; if [[ "$CASE" = *-go ]]; then return 0; fi; return 81 ;; *) exit 92 ;; esac
    }
    aws() {
      case "$1 $2" in
        'sts get-caller-identity') return 0 ;;
        'cloudformation describe-stacks') echo local ;;
        'ssm send-command') echo request ;;
        'ssm get-command-invocation')
          if [[ "$*" == *StandardOutputContent* ]]; then
            if [[ "$CASE" != unknown ]]; then echo repo:1234567; echo; fi
          else echo Success; fi ;;
        'ecr get-login-password') return 0 ;;
        'rds describe-db-snapshots')
          if [[ "$*" == *sort_by* ]]; then
            echo "clor-pg-rel-abc1234 clor-pg-rel-aaa0000"
          elif [[ "$*" == *--db-snapshot-identifier* ]]; then
            case "$CASE" in
              verify-denied) return 1 ;;
              empty) return 0 ;;
              wrong) printf 'other-db\\tmanual\\tavailable\\n' ;;
              failed) printf 'clor-pg\\tmanual\\tfailed\\n' ;;
              *) printf 'clor-pg\\tmanual\\tavailable\\n' ;;
            esac
          else
            case "$CASE" in
              denied) return 1 ;;
              fresh) return 0 ;;
              ready) echo available ;;
              failed) echo failed ;;
              *) echo creating ;;
            esac
          fi ;;
        'rds wait') [[ "$CASE" != timeout ]] ;;
        'rds create-db-snapshot') return 0 ;;
        'rds delete-db-snapshot') echo "delete-db-snapshot --db-snapshot-identifier $4" >&2 ;;
        *) exit 94 ;;
      esac
    }
    case "$CASE" in
      *-go) source scripts/release-aws.sh --go ;;
      legacy-api) source scripts/release-aws.sh --go --skip-web ;;
      *) source scripts/release-aws.sh --stage ;;
    esac
  `;
  const result = spawnSync('bash', ['-c', script, 'scripts/release-aws.sh'], {
    encoding: 'utf8', timeout: 5000,
    env: { PATH: process.env.PATH, CASE: mode, HOME: '/nonexistent', AGENT_SIGNING_KEY_FILE: '/nonexistent/key' },
  });
  expect(result.error).toBeUndefined();
  return { code: result.status, output: result.stdout + result.stderr };
}

describe('AWS release backup before database changes', () => {
  it.each(['denied', 'timeout', 'wrong', 'failed', 'verify-denied', 'empty'])('stops before build or retention on %s', mode => {
    const { code, output } = stage(mode);
    expect(code, output).toBe(1);
    expect(output).toMatch(/Stopped: .*snapshot/i);
    expect(output).not.toMatch(/BUILD|delete-db-snapshot|create-db-snapshot/);
  });
  it.each(['fresh', 'retry', 'ready'])('waits and verifies the %s snapshot and keeps it during cleanup', mode => {
    const { code, output } = stage(mode);
    expect(code, output).toBe(81);
    expect(output.includes('create-db-snapshot')).toBe(mode === 'fresh');
    expect(output).toContain('wait db-snapshot-available');
    expect(output).toContain('Verified snapshot clor-pg-rel-abc1234');
    expect(output).not.toContain('delete-db-snapshot --db-snapshot-identifier clor-pg-rel-abc1234');
    expect(output).toContain('delete-db-snapshot --db-snapshot-identifier clor-pg-rel-aaa0000');
  });
});

// Execute the host script in a disposable directory. External commands are
// local substitutes, including the readiness probe and the image check.
function cutover(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'clor-cutover-'));
  try {
    const source = readFileSync('deploy/aws/clor-server.sh', 'utf8');
    expect(source).toContain('cd /opt/clor');
    writeFileSync(join(dir, 'calls'), '');
    const local = source.replace('cd /opt/clor', 'cd "$TEST_ROOT"');
    writeFileSync(join(dir, 'clor-server.sh'), local, { mode: 0o700 });
    writeFileSync(join(dir, '.env'), 'API_IMAGE=repo:1234567\nORIGIN_HOST=local\n');
    const stub = (tool, body) => writeFileSync(join(dir, tool), '#!/bin/bash\n' + body, { mode: 0o700 });
    stub('aws', 'for k in DB_HOST DB_PASSWORD JWT_SECRET MAIL_SECRET_KEY EDGE_SECRET JOBS_TOKEN; do echo "$k\ttest"; done');
    stub('sleep', 'exit 0');
    stub('curl', '[[ "$CASE" != unhealthy || "$*" != *8080/ready* ]]');
    stub('docker', `
      echo "$*" >> calls
      case "$*" in
        *--entrypoint*) [[ "$CASE" != incompatible && "$*" != *repo:1234567* ]] ;;
        "ps --filter"*) if [ "$CASE" = preview ]; then echo preview; fi ;;
        "compose ps"*) if [ "$CASE" = busy ]; then echo running; fi ;;
        *PRIVACY_CHECK=before*) [[ "$CASE" != capacity ]] ;;
        *PRIVACY_CHECK=after*) [[ "$CASE" != residual ]] ;;
        *MIGRATE_ONLY=1*) [[ "$CASE" != failed ]] ;;
        *) exit 0 ;;
      esac
    `);
    const run = (...args) => spawnSync('bash', ['./clor-server.sh', ...args], {
      cwd: dir, timeout: 5000, encoding: 'utf8',
      env: { PATH: dir + ':/usr/bin:/bin', CASE: mode, TEST_ROOT: dir },
    });
    const result = run('privacy-cutover', 'repo:abc1234', mode === 'moved' ? 'repo:9999999' : 'repo:1234567');
    expect(result.error).toBeUndefined();
    if (mode === 'ok') {
      expect(result.status, result.stderr).toBe(0);
      const rollback = run('switch', 'repo:1234567');
      expect(rollback.status).toBe(1);
      expect(rollback.stderr).toContain('Refusing a pre-consent API image');
    }
    return {
      code: result.status, error: result.stderr,
      calls: readFileSync(join(dir, 'calls'), 'utf8'),
      env: readFileSync(join(dir, '.env'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('first employee privacy rollout', () => {
  it.each(['legacy-go', 'current-go'])('uses the actual serving version for %s', (mode) => {
    const { code, output } = stage(mode);
    expect(code, output).toBe(82);
    expect(output.includes('on the server: employee privacy cutover')).toBe(mode === 'legacy-go');
    expect(output.includes('on the server: apply the migrations')).toBe(mode === 'current-go');
    expect(output).toContain('Verified snapshot');
  });
  it('stops before building on unknown serving state', () => {
    const { code, output } = stage('unknown');
    expect(code).toBe(1);
    expect(output).toContain('Cannot establish the serving revision');
    expect(output).not.toContain('BUILD');
  });
  it.each(['legacy', 'legacy-api'])('refuses an incomplete upgrade for %s', (mode) => {
    const { code, output } = stage(mode);
    expect(code).toBe(1);
    expect(output).toContain('requires Go');
    expect(output).not.toContain('BUILD');
  });
  it('drains before migration, verifies before switch and refuses legacy rollback', () => {
    const { code, error, calls, env } = cutover('ok');
    expect(code, error).toBe(0);
    expect(calls).toMatch(/PRIVACY_CHECK=before[\s\S]*compose stop ticker app[\s\S]*MIGRATE_ONLY=1[\s\S]*PRIVACY_CHECK=after[\s\S]*--name clor-api-next[\s\S]*compose up -d/);
    expect(env).toContain('API_IMAGE=repo:abc1234');
  });
  it.each(['incompatible', 'moved', 'busy', 'preview', 'failed', 'capacity', 'residual'])('halts without starting workers on %s', (mode) => {
    const { code, calls } = cutover(mode);
    expect(code).toBe(1);
    if (mode !== 'failed' && mode !== 'residual') expect(calls).not.toContain('MIGRATE_ONLY=1');
    if (mode === 'incompatible' || mode === 'capacity') expect(calls).not.toContain('compose stop');
    expect(calls).not.toContain('compose up');
  });
  it('does not restart the old API when readiness fails', () => {
    const { code, calls, env } = cutover('unhealthy');
    expect(code).toBe(1);
    expect(calls.match(/compose up/g)).toHaveLength(1);
    expect(env).toContain('API_IMAGE=repo:abc1234');
  });
});
