// Offline check using the same SDK and expression packages as the pinned n8n image.
// Only run this against the reviewed, checked-in workflow.
const assert = require('node:assert/strict');
const { workflow, validateWorkflow } = require('@n8n/workflow-sdk');
const { Expression } = require('n8n-workflow');
const { Tournament } = require('@n8n/tournament');
Expression.registerLegacyEvaluator(Tournament);
const engine = new Expression('Asia/Kolkata');

function verify(source, name, path) {

  const built = workflow.fromJSON(source);
  const result = validateWorkflow(built);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  const graph = built.toJSON();
  assert.deepEqual(graph.connections, source.connections);
  assert.equal(source.active, false);
  assert.equal(source.nodes.length, 4);
  const get = name => source.nodes.find(node => node.name === name);
  const next = (name, branch = 0) => get(graph.connections[name].main[branch][0].node);
  const trigger = get(name);
  assert.equal(trigger.parameters.authentication, 'headerAuth');
  assert.equal(trigger.parameters.httpMethod, 'POST');
  assert.equal(trigger.parameters.path, path);
  assert.equal(trigger.parameters.responseMode, 'responseNode');
  const gate = next(trigger.name);
  assert.equal(gate.type, 'n8n-nodes-base.if');
  assert.equal(next(gate.name, 0).parameters.options.responseCode, 200);
  assert.equal(next(gate.name, 1).parameters.options.responseCode, 400);

  return function run(body) {
    const context = { $: name => {
      assert.equal(name, trigger.name);
      return { first: () => ({ json: { body } }) };
    } };
    const valid = engine.resolveSimpleParameterValue(gate.parameters.conditions.conditions[0].leftValue, context);
    assert.equal(typeof valid, 'boolean');
    const target = next(gate.name, valid ? 0 : 1);
    assert.equal(target.type, 'n8n-nodes-base.respondToWebhook');
    const response = engine.resolveSimpleParameterValue(target.parameters.responseBody, context);
    return typeof response === 'string' ? JSON.parse(response) : response;
  };
}

const run = verify(require('./sales-follow-ups.json'), 'Sales batch', 'clor-sales-v1');
const fresh = { stage: 'NEW', overdue: false };
const demo = { stage: 'DEMO_DONE', overdue: false };
const contact = { stage: 'CONTACTED', overdue: false };
const batch = leads => ({ version: 1, leads });
assert.deepEqual(run(batch([contact, demo, fresh, { ...contact, overdue: true }, fresh])),
  { version: 1, order: [3, 2, 4, 1, 0] });
assert.deepEqual(run(batch(Array(8).fill(fresh))).order, [0, 1, 2, 3, 4, 5, 6, 7]);
for (const input of [null, {}, { version: 2, leads: [fresh, demo] }, batch([fresh]), batch(Array(9).fill(fresh)),
  batch([fresh, null]), batch([fresh, { ...demo, stage: 'CLOSED' }]), batch([fresh, { ...demo, overdue: 'yes' }]),
  batch([fresh, { ...demo, email: 'private@example.com' }]), { ...batch([fresh, demo]), send: true }]) {
  assert.deepEqual(run(input), { error: 'invalid_batch' });
}
process.stdout.write('Sales workflow passed SDK validation, connection checks and 12 synthetic cases.\n');

const triage = verify(require('./team-triage.json'), 'Team batch', 'clor-triage-v1');
const queues = { incidents: ['seen', 'unacknowledged'], payments: ['pending', 'past_due'],
  support: ['reply', 'unassigned', 'follow_up'] };
assert.deepEqual(triage({ version: 1, queues }), {
  version: 1, orders: { incidents: [1, 0], payments: [1, 0], support: [2, 1, 0] },
});
assert.deepEqual(triage({ version: 1, queues: { support: ['assigned', 'reply', 'reply'] } }),
  { version: 1, orders: { support: [1, 2, 0] } });
for (const invalid of [null, {}, { incidents: [] }, { support: ['seen'] }, { payments: ['send'] },
  { support: [{ email: 'test@example.com' }] }, { incidents: Array(4).fill('seen') }, { unknown: ['seen'] }]) {
  assert.deepEqual(triage({ version: 1, queues: invalid }), { error: 'invalid_batch' });
}
assert.deepEqual(triage({ version: 1, queues, send: true }), { error: 'invalid_batch' });
console.log('Team triage passed SDK validation, wiring, ordering, ties and rejection tests.');
