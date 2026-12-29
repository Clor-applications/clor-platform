import { opsAgentReport, opsAgents } from './api';
import { agentLabels } from './teamRequest';

// Only an explicit assignment can produce a preview. A question can
// only read an existing agent report. Neither uses model output.
const topics = {
  incidents: /^(?:critical )?(?:incidents?|alerts?|outages?)$/,
  support: /^(?:urgent )?(?:support )?tickets?$|^support$/,
  reviews: /^payment reviews?$/,
  onboarding: /^(?:stalled )?onboarding$/,
  trial: /^(?:free )?trials?(?: follow[ -]?ups?)?$/,
  renewal: /^(?:subscription )?renewals?$/,
  sales: /^(?:due |new )?(?:sales )?(?:leads?|enquiries|enquiry|demos?)$|^sales$/,
  finance: /^(?:overdue |unpaid )?invoices?$|^finance$/,
};
const normalize = text => text.trim().toLowerCase().replace(/\s+/g, ' ');
const hint = { error: 'Try “Ask Sales to check leads” or “Assign onboarding to Support”.' };

export function agentRequest(text, previous) {
  const words = normalize(text).replace(/^(?:(?:can|could|would) you )?(?:please )?/, '').replace(/[.?!]$/, '');
  if (previous?.counts && /^(?:check|run)(?: those| them| that)? again$/.test(words)) {
    return { name: normalize(previous.agent.name), id: previous.agent.id, checks: previous.counts.map(r => r.check), mode: 'read' };
  }
  if (/^(?:get|ask|have) (?:the )?team (?:to )?check /.test(words)) return null;
  const assign = /^assign (.+?) to (.+)$/.exec(words);
  const named = /^(?:ask|have|get|tell) (.+?) (?:to )?(check|review|monitor|watch) (.+)$/.exec(words)
    || /^([^,]+), (?:please )?(check|review|monitor|watch) (.+)$/.exec(words);
  if (!assign && !named) {
    return /\b(?:assign|delegate|ask .+ to|have .+ (?:check|monitor|watch))\b/.test(words) ? hint : null;
  }
  const name = assign ? assign[2] : named[1];
  const task = assign ? assign[1] : named[3];
  if (name.length > 60 || /[,;&]|\b(?:and|or|not|except|without|instead)\b/.test(name)) return hint;
  const checks = task.split(/, (?:and )?| and | & /).map(part =>
    Object.keys(topics).find(key => topics[key].test(part.replace(/^the /, ''))));
  if (checks.includes(undefined) || new Set(checks).size !== checks.length) return hint;
  return { name, checks, mode: assign ? 'assign' : ['watch', 'monitor'].includes(named[2]) ? 'monitor' : 'read' };
}

const describe = checks => checks.map(check => agentLabels[check]).join(', ');

export async function planAgent(request, assignments) {
  const team = await opsAgents();
  if (!team.enabled) return { error: 'Internal assistants are off.' };
  const matches = team.agents.filter(a => normalize(a.name) === request.name);
  if (matches.length !== 1 || (request.id && request.id !== matches[0].id)) return { error: 'Use the exact name from Agents.' };
  const { id, name, schedule, checks } = matches[0];
  const agent = { id, name, schedule };
  if (schedule === 'paused') return { agent, message: 'This agent is paused.' };
  if (request.mode === 'monitor' && schedule !== 'every15m') return { agent, message: 'This agent only runs on demand.' };
  const off = request.checks.filter(k => ['trial', 'onboarding', 'renewal'].includes(k) && !assignments.grants[k]);
  if (off.length) return { agent, message: 'Off in Delegate work · ' + describe(off) };
  const missing = request.checks.filter(check => !checks.includes(check));
  if (request.mode !== 'read') {
    if (!missing.length) return { agent, message: 'Already assigned · ' + describe(request.checks) };
    return { agent, message: describe(missing), preview: {
      checks: missing, revision: team.revision, switchRevision: assignments.switchRevision, assignmentRevision: assignments.revision,
    } };
  }
  if (missing.length) return { agent, message: 'Not assigned · ' + describe(missing) };
  const report = await opsAgentReport(id);
  const rows = report.results.find(result => result.id === id)?.rows;
  if (!rows || report.revision !== team.revision || report.switchRevision !== assignments.switchRevision) {
    return { error: 'The team changed. Refresh and ask again.' };
  }
  const counts = request.checks.map(check => ({ check, count: rows.find(r => r.check === check)?.count }));
  if (counts.some(row => row.count == null)) return { agent, message: 'Check unavailable. Review Delegate work.' };
  return { agent, counts, at: report.at };
}
