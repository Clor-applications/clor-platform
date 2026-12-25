// @vitest-environment node
/**
 * The move to a faster API server (deploy/aws/README.md): the parts that would
 * hurt the live service if they drifted. No AWS account is needed.
 */
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const template = readFileSync('deploy/aws/clor.cloudformation.yaml', 'utf8');
const resource = (name) => template.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  (?:# |[A-Z]\\w*:)|\\n[A-Z]\\w*:)`))[1];

describe('the AWS stack', () => {
  it('names exact system images, so an unrelated update never replaces a server', () => {
    expect(template).not.toMatch(/AWS::SSM::Parameter::Value/);
    expect(template.match(/Type: AWS::EC2::Image::Id\n {4}Default: ami-[0-9a-f]{17}\n/g)).toHaveLength(2);
  });

  it('starts both servers with the same script', () => {
    const script = (name) => resource(name).split('Fn::Base64: |')[1].trim();
    expect(script('ApiServer')).toContain('mkdir -p /opt/clor');
    expect(script('ApiServerNext')).toBe(script('ApiServer'));
  });

  it('puts the next server beside the database and gives it no burst credits', () => {
    expect(resource('ApiServerNext')).toContain('SubnetId: !Ref SubnetB');
    expect(resource('ApiServerNext')).not.toContain('CreditSpecification');
    expect(resource('ApiServer')).toContain('SubnetId: !Ref SubnetA');
  });

  it('keeps today’s single server unless asked', () => {
    expect(template).toMatch(/ApiServers:\n {4}Type: String\n {4}Default: first-only\n/);
  });
});

describe('the check before every change of the stack', () => {
  const check = (changes, allowed = '', set = {}) => spawnSync(process.execPath, ['scripts/check-stack-change.mjs', allowed], {
    encoding: 'utf8',
    input: JSON.stringify({ Status: 'CREATE_COMPLETE', Changes: changes.map((c) => ({ ResourceChange: c })), ...set }),
  }).status;
  const address = { Action: 'Modify', LogicalResourceId: 'ApiAddress', Replacement: 'False' };
  const add = { Action: 'Add', LogicalResourceId: 'ApiServerNext' };

  it('passes what the step is for', () => {
    expect(check([address])).toBe(0);
    expect(check([add, { Action: 'Modify', LogicalResourceId: 'ImageStore', Replacement: 'False' }], 'Add:ApiServerNext')).toBe(0);
    expect(check([{ Action: 'Remove', LogicalResourceId: 'ApiServer' }], 'Remove:ApiServer')).toBe(0);
  });

  it.each([
    ['the database is touched', [address, { Action: 'Modify', LogicalResourceId: 'Database', Replacement: 'False' }], ''],
    ['the live server would be replaced', [add, { Action: 'Modify', LogicalResourceId: 'ApiServer', Replacement: 'True' }], 'Add:ApiServerNext'],
    ['the address might be replaced', [{ ...address, Replacement: 'Conditional' }], ''],
    ['a server is deleted by another step', [address, { Action: 'Remove', LogicalResourceId: 'ApiServer' }], ''],
    ['the step’s own change is missing', [address], 'Add:ApiServerNext'],
    ['there is nothing to read', [], ''],
  ])('refuses when %s', (_why, changes, allowed) => {
    expect(check(changes, allowed)).toBe(1);
  });

  it('refuses a plan it can only see part of', () => {
    expect(check([address], '', { NextToken: 'more' })).toBe(1);
    expect(check([address], '', { Status: 'FAILED' })).toBe(1);
  });
});

// The move script itself, with stand-ins for AWS, the servers and the network.
function move(step, { at = 'both-first-live', broken = '', go = true } = {}) {
  const script = `
    sleep() { return 0; }
    curl() { [ "$BROKEN" != ready ]; }
    aws() {
      echo "aws $*" | tr '\\n' ' ' | cut -c1-400 >&2; echo >&2
      case "$1 $2" in
        'cloudformation describe-stacks')
          case "$*" in
            *ParameterValue*) echo "$AT" ;;
            *FirstApiServerId*) echo i-first ;;
            *) echo i-next ;;
          esac ;;
        'cloudformation deploy') echo 'arn:aws:cloudformation:ap-south-1:0:changeSet/x/1' ;;
        'cloudformation describe-change-set')
          local id=ApiAddress; [ "$BROKEN" != plan ] || id=Database
          echo '{"Status":"CREATE_COMPLETE","Changes":[{"ResourceChange":{"Action":"Modify","Replacement":"False","LogicalResourceId":"'$id'"}}]}' ;;
        'cloudformation execute-change-set') [ "$BROKEN" != apply ] ;;
        'cloudformation wait') return 0 ;;
        'ssm describe-instance-information') [ "$BROKEN" = next-dead ] && echo ConnectionLost || echo Online ;;
        'ssm send-command') echo request ;;
        'ssm get-command-invocation')
          case "$*" in *Status*) echo Success ;; *) echo 0.dkr.ecr.ap-south-1.amazonaws.com/clor/api:abc1234; echo ;; esac ;;
        'ecr batch-get-image') [ "$BROKEN" = no-arm ] && echo '"amd64"' || echo '"arm64"' ;;
        *) exit 94 ;;
      esac
    }
    source scripts/move-api-server.sh ${step} ${go ? '--go' : ''}
  `;
  const r = spawnSync('bash', ['-c', script, 'scripts/move-api-server.sh'], {
    encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, AT: at, BROKEN: broken },
  });
  expect(r.error).toBeUndefined();
  return { code: r.status, out: r.stdout, calls: r.stderr };
}
const order = (calls, ...parts) => parts.map((p) => calls.indexOf(p));

describe('moving the live API', () => {
  it('does nothing without --go', () => {
    const { code, out, calls } = move('switch', { go: false });
    expect(code).toBe(0);
    expect(out).toContain('CUSTOMERS ARE OFFLINE');
    expect(calls).not.toMatch(/send-command|cloudformation deploy|execute-change-set/);
  });

  it('switch checks the plan, stops the first server, moves the address, then starts the next', () => {
    const { code, out, calls } = move('switch');
    expect(code, calls).toBe(0);
    const [plan, stopFirst, apply, start] = order(calls, 'describe-change-set', '--profile console stop', 'execute-change-set', './clor-server.sh switch');
    // The start command carries the server's files, so it is cut short in the log: look for its target.
    expect(plan).toBeGreaterThan(-1);
    expect(calls).toMatch(/cloudformation deploy --stack-name clor .*--tags app=clor/);
    expect(stopFirst).toBeGreaterThan(plan);
    expect(apply).toBeGreaterThan(stopFirst);
    expect(start === -1 ? calls.lastIndexOf('send-command --instance-ids i-next') : start).toBeGreaterThan(apply);
    expect(out).toContain('Serving again');
  });

  it.each(['plan', 'no-arm'])('switch stops before customers notice when %s is wrong', (broken) => {
    const { code, calls } = move('switch', { broken });
    expect(code).toBe(1);
    expect(calls).not.toMatch(/console stop|execute-change-set/);
  });

  it('switch starts the first server again when AWS does not move the address', () => {
    const { code, calls } = move('switch', { broken: 'apply' });
    expect(code).toBe(1);
    expect(calls.indexOf('console up -d')).toBeGreaterThan(calls.indexOf('execute-change-set'));
  });

  it('switch says how to return when the next server does not answer', () => {
    const { code, calls } = move('switch', { broken: 'ready' });
    expect(code).toBe(1);
    expect(calls).toContain('move-api-server.sh back --go');
  });

  it('back works even when the next server is dead', () => {
    const { code, out, calls } = move('back', { at: 'both-second-live', broken: 'next-dead' });
    // Everything reads as unreachable here, so it moves the address and then says the first is not serving.
    expect(out).toContain('going on without it');
    expect(calls).toContain('execute-change-set');
    expect(code).toBe(1);
  });

  it('refuses a step out of order', () => {
    expect(move('retire').code).toBe(1);
    expect(move('switch', { at: 'first-only' }).calls).toContain("starts from 'both-first-live'");
  });
});
