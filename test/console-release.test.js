// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Run the real release branch with a private directory and no cloud or Docker calls.
function release(failure = '', previous = true) {
  const dir = mkdtempSync(join(tmpdir(), 'clor-console-release-'));
  const file = name => join(dir, name);
  const command = (name, body) => writeFileSync(file(name), '#!/bin/bash\nset -eu\n' + body, { mode: 0o700 });
  try {
    const script = readFileSync('deploy/aws/clor-server.sh', 'utf8');
    expect(script).toContain('\ncd /opt/clor\n');
    command('release', script.replace('\ncd /opt/clor\n', '\ncd "$WORK"\n').replace(' -lt 20 ', ' -lt 2 '));
    command('curl', 'echo test-region');
    command('sleep', 'exit 0');
    command('mv', `if [[ "$FAIL" = save && "$2" = .env ]]; then exit 1; fi
      exec /bin/mv "$@"`);
    command('aws', `printf 'CONSOLE_SESSION_SECRET\\tprivate-sample\\nCONSOLE_DATABASE_URL\\ttest-db\\n'
      if [[ "$FAIL" != secrets ]]; then printf 'CONSOLE_EDGE_SECRET\\ttest-edge\\n'; fi`);
    command('docker', `
      echo "$* on \${CONSOLE_IMAGE:-saved}" >> calls
      case "$*" in
        "pull "*) ;;
        *" run "*)
          [[ "$CONSOLE_IMAGE" = new && -f "$CONSOLE_ENV_FILE" ]]
          grep -q private-sample "$CONSOLE_ENV_FILE"
          [[ "$*" = *CONSOLE_RELEASE_CHECK=1* && "$*" = *--no-deps* ]]
          [[ "$FAIL" != start ]] || exit 1
          echo test-container ;;
        "exec test-container "*) [[ "$FAIL" != database ]] ;;
        "rm -f test-container") ;;
        *" up "*)
          if [[ "$CONSOLE_IMAGE" = new ]]; then
            [[ "$FAIL" != replace ]] || exit 1
          else
            grep -q previous console.env
            grep -q CONSOLE_IMAGE=old .env
          fi ;;
        *" exec "*)
          if [[ "$CONSOLE_IMAGE" = new ]]; then
            [[ "$FAIL" != health && "$FAIL" != both ]]
          else
            [[ "$FAIL" != both ]]
          fi ;;
        *" rm "*) ;;
        *) exit 2 ;;
      esac`);
    const base = 'API_IMAGE=app\nORIGIN_HOST=origin.test\n';
    writeFileSync(file('.env'), base + (previous ? 'CONSOLE_IMAGE=old\n' : ''));
    if (previous && failure !== 'missing') writeFileSync(file('console.env'), 'previous');
    const result = spawnSync(file('release'), ['console', 'new'], {
      cwd: dir, encoding: 'utf8', timeout: 10000,
      env: { WORK: dir, FAIL: failure, PATH: dir + ':/usr/bin:/bin' },
    });
    const read = name => readdirSync(dir).includes(name) ? readFileSync(file(name), 'utf8') : '';
    const log = result.stdout + result.stderr;
    const calls = read('calls');
    expect(result.error).toBeUndefined();
    expect(result.status, log).toBe(failure ? 1 : 0);
    expect(log + calls).not.toContain('private-sample');
    expect(readdirSync(dir).filter(n => n.includes('.new') || n.startsWith('.console-'))).toEqual([]);
    expect(read('.env')).toBe(base + (failure ? (previous ? 'CONSOLE_IMAGE=old\n' : '') : 'CONSOLE_IMAGE=new\n'));
    if (failure) expect(read('console.env')).toBe(previous && failure !== 'missing' ? 'previous' : '');
    else expect(read('console.env')).toContain('test-db');
    return { calls, log };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

it.each(['missing', 'secrets', 'start', 'database'])('keeps the working Console on a %s failure', failure => {
  const { calls } = release(failure);
  expect(calls).not.toMatch(/ up /);
  if (failure === 'database') expect(calls).toContain('rm -f test-container');
});

it.each(['replace', 'health', 'save'])('restores the previous Console on a %s failure', failure => {
  const { calls, log } = release(failure);
  expect(calls).toMatch(/ up .* on new[\s\S]+ up .* on old[\s\S]+ exec .* on old/);
  expect(log).toContain('previous Console is healthy');
});

it('escalates instead of claiming recovery when both versions fail', () => {
  expect(release('both').log).toContain('could not verify recovery');
});

it('cleans up a failed first installation without fabricating a rollback', () => {
  expect(release('health', false).calls).toMatch(/ rm .*console on new/);
});

it.each([true, false])('checks the candidate before persisting a healthy replacement, previous=%s', previous => {
  const { calls } = release('', previous);
  expect(calls).toMatch(/ run .* on new[\s\S]+exec test-container[\s\S]+rm -f test-container[\s\S]+ up .* on new/);
});
