// @vitest-environment node
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// Source the actual release script with local substitutes. Stop at the image build.
// No cloud credentials, tags, network, image build or migration are needed.
function stage(mode) {
  const script = `
    git() {
      case "$1" in
        rev-parse) echo abc1234 ;;
        log) echo example ;;
        fetch|tag|status) return 0 ;;
        *) exit 93 ;;
      esac
    }
    sleep() { return 0; }
    docker() {
      case "$1" in info|login) return 0 ;; buildx) echo "BUILD"; return 81 ;; *) exit 92 ;; esac
    }
    aws() {
      case "$1 $2" in
        'sts get-caller-identity') return 0 ;;
        'cloudformation describe-stacks') echo local ;;
        'ssm send-command') echo request ;;
        'ssm get-command-invocation') echo Success ;;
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
    source scripts/release-aws.sh --stage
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
