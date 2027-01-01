import { verifyDemoCalendar } from '../services/aiWorkspace/googleCalendar.js';
import { marketingCalendar, marketingDecision, reviewMarketing } from '../services/aiWorkspace/marketingStudio.js';
import { historyInput, customerHistory } from '../services/aiWorkspace/customerHistory.js';
import { agendaPeriod, demoAgenda, marketingPeriod, marketingReport } from '../services/aiWorkspace/business.js';
import { classifyReport, testCentralModel } from '../services/aiWorkspace/localModel.js';
import { reportRequest } from '../services/aiWorkspace/inferenceProtocol.js';
import { publicPricing } from './pricing.js';
import { publishedBook } from '../services/pricing/books.js';
import { taxSetting } from '../services/pricing/settings.js';
import { followUpInput } from '../services/aiWorkspace/agentFollowUps.js';
import { assignChecks, assignChecksInput, agentDirectory, manageFollowUp, runAgents, saveAgent, saveAgentInput } from '../services/aiWorkspace/agents.js';
import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { enquiries, enquiryQuery } from '../services/aiWorkspace/enquiries.js';
import { assignmentCommand, assignmentReport, runAssignmentCommand } from '../services/aiWorkspace/assignments.js';
import { costsRequest, saveCosts } from '../services/aiWorkspace/meter.js';
import { lastCheck, period, usageReport } from '../services/aiWorkspace/monitor.js';
import { DraftError } from '../services/aiWorkspace/support.js';
import { dashboard, draftGuide, preview, previewRequest, requireEnabled, review, reviewRequest } from '../services/aiWorkspace/opsDrafts.js';

export const opsAssistantsRouter = Router();
opsAssistantsRouter.use('/ops/assistants', requireAuth, requireOperator);

function staffOnly(load: (req: Request, role: string) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const result = await outsideTenant('ops: internal assistants for CLOR sales, support and billing', () => load(req, res.locals.operatorRole));
      res.json(result);
    } catch (error) {
      if (error instanceof DraftError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  };
}

// Same visibility and calculated periods as clor.in. Never return samples,
// hidden plans or draft books. The question stays in the staff browser.
opsAssistantsRouter.get('/ops/assistants/pricing', requireOperatorRole('SALES', 'SUPPORT', 'BILLING'), staffOnly(async () => {
  const revision = await requireEnabled();
  const [book, tax] = await Promise.all([publishedBook(), taxSetting()]);
  if (await requireEnabled() !== revision) throw new DraftError(409, 'Assistant settings changed. Refresh and try again.');
  if (!book) return { version: null, plans: [] };
  const { version, plans, gst, apps } = publicPricing(book, tax);
  return { version, plans, gst, apps };
}));

async function whileEnabled<T>(run: () => Promise<T>) {
  const revision = await requireEnabled();
  const result = await run();
  if (await requireEnabled() !== revision) throw new DraftError(409, 'Assistant settings changed. Refresh and try again.');
  return result;
}

opsAssistantsRouter.post('/ops/assistants/customer-history', requireOperatorRole('SUPER_ADMIN'), staffOnly(req => {
  const input = historyInput.safeParse(req.body);
  if (!input.success) throw new DraftError(400, 'Select an enquiry to view its history.');
  return whileEnabled(() => customerHistory(req.auth!.userId, input.data));
}));

opsAssistantsRouter.get('/ops/assistants/marketing/calendar', requireOperatorRole('SUPER_ADMIN'),
  staffOnly(() => whileEnabled(() => marketingCalendar())));

opsAssistantsRouter.post('/ops/assistants/marketing/review', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp,
  staffOnly(req => {
    const decision = marketingDecision.safeParse(req.body);
    if (!decision.success) throw new DraftError(400, 'Check the marketing item and review decision.');
    return reviewMarketing(req.auth!.userId, decision.data);
  }));

opsAssistantsRouter.get('/ops/assistants/marketing', requireOperatorRole('SUPER_ADMIN'), staffOnly(req => {
  const request = marketingPeriod.safeParse(req.query);
  if (!request.success) throw new DraftError(400, 'Choose 7, 30 or 90 days.');
  return whileEnabled(() => marketingReport(Number(request.data.days)));
}));

opsAssistantsRouter.post('/ops/assistants/calendar-check', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp,
  staffOnly(req => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length) {
      throw new DraftError(400, 'Check only the configured CLOR calendar.');
    }
    return whileEnabled(verifyDemoCalendar);
  }));

opsAssistantsRouter.get('/ops/assistants/demo-agenda', requireOperatorRole('SUPER_ADMIN'), staffOnly(req => {
  const request = agendaPeriod.safeParse(req.query);
  if (!request.success) throw new DraftError(400, 'Choose today or tomorrow.');
  return whileEnabled(() => demoAgenda(request.data.day));
}));

// Only generic concepts are accepted. A plan selects a read-only view and
// cannot execute an agent command, open a record, or approve a draft.
opsAssistantsRouter.post('/ops/assistants/report-plan', requireOperatorRole('SUPER_ADMIN'), staffOnly(req => {
  const input = reportRequest.safeParse(req.body);
  if (!input.success) throw new DraftError(400, 'Choose valid report concepts.');
  return whileEnabled(async () => ({ plan: await classifyReport(input.data) }));
}));

opsAssistantsRouter.post('/ops/assistants/test-model', requireOperatorRole('SALES'), staffOnly(req => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length) throw new DraftError(400, 'The sample takes no input.');
  return whileEnabled(testCentralModel);
}));

opsAssistantsRouter.get('/ops/assistants/agents', requireOperatorRole('SUPER_ADMIN'), staffOnly(() => agentDirectory()));

opsAssistantsRouter.post('/ops/assistants/agents', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp, staffOnly(req => {
  const parsed = saveAgentInput.safeParse(req.body);
  if (!parsed.success) throw new DraftError(400, 'Check the agent name, instructions, schedule and selected checks.');
  return saveAgent(req.auth!.userId, parsed.data);
}));

opsAssistantsRouter.post('/ops/assistants/agents/:id/checks', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp,
  staffOnly(req => {
    const parsed = assignChecksInput.safeParse(req.body);
    if (!parsed.success) throw new DraftError(400, 'Choose valid agent checks.');
    return assignChecks(req.auth!.userId, String(req.params.id), parsed.data);
  }));

opsAssistantsRouter.post('/ops/assistants/agents/:id/follow-ups', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp,
  staffOnly(req => {
    const parsed = followUpInput.safeParse(req.body);
    if (!parsed.success) throw new DraftError(400, 'Check the follow-up and deadline.');
    return manageFollowUp(req.auth!.userId, String(req.params.id), parsed.data);
  }));

opsAssistantsRouter.get('/ops/assistants/agents/:id/report', requireOperatorRole('SUPER_ADMIN'),
  staffOnly(req => runAgents(String(req.params.id))));

opsAssistantsRouter.get('/ops/assistants/enquiries', requireOperatorRole('SALES', 'SUPPORT'), staffOnly((req, role) => {
  const query = enquiryQuery.safeParse(req.query);
  if (!query.success) throw new DraftError(400, 'Choose a valid enquiry queue and page.');
  return enquiries(req.auth!.userId, role, query.data);
}));

opsAssistantsRouter.get('/ops/assistants/assignments', requireOperatorRole(), staffOnly(() => assignmentReport()));

opsAssistantsRouter.post('/ops/assistants/assignments', requireOperatorRole(), requireOperatorStepUp, staffOnly(req => {
  const input = assignmentCommand.safeParse(req.body);
  if (!input.success) throw new DraftError(400, 'Check the assignment and try again.');
  return runAssignmentCommand(req.auth!.userId, input.data);
}));

opsAssistantsRouter.get('/ops/assistants/health', requireOperatorRole(), staffOnly(() => lastCheck()));

opsAssistantsRouter.get('/ops/assistants/usage', requireOperatorRole(), staffOnly(req => {
  const parsed = period.safeParse(req.query);
  if (!parsed.success) throw new DraftError(400, 'Choose today, seven days or thirty days.');
  return usageReport(Number(parsed.data.days));
}));

opsAssistantsRouter.put('/ops/assistants/costs', requireOperatorRole(), requireOperatorStepUp, staffOnly(req => {
  const parsed = costsRequest.safeParse(req.body);
  if (!parsed.success) throw new DraftError(400, 'Check the rate and daily budget.');
  return saveCosts(req.auth!.userId, parsed.data);
}));

opsAssistantsRouter.get('/ops/assistants', requireOperatorRole('SALES', 'BILLING'),
  staffOnly((req, role) => dashboard(req.auth!.userId, role)));

function draftHandler(guide: boolean) {
  return staffOnly(async (req, role) => {
    const parsed = previewRequest.safeParse(req.body);
    if (!parsed.success) throw new DraftError(400, 'Choose a record from the current list.');
    const { kind, id, updatedAt, deviceQuestion } = parsed.data;
    if (role !== 'SUPER_ADMIN' && role !== (kind === 'sales' ? 'SALES' : 'BILLING')) {
      throw new DraftError(403, 'Your role does not allow this draft.');
    }
    const record = { kind, id, updatedAt };
    return guide ? draftGuide(record) : preview(req.auth!.userId, record, deviceQuestion);
  });
}
opsAssistantsRouter.post('/ops/assistants/draft-guide', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp, draftHandler(true));
opsAssistantsRouter.post('/ops/assistants/preview', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp, draftHandler(false));

opsAssistantsRouter.post('/ops/assistants/:id/review', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp,
  staffOnly(async (req, role) => {
    const input = reviewRequest.safeParse(req.body);
    if (!input.success) throw new DraftError(400, 'Choose whether to copy or discard the draft.');
    return review(req.auth!.userId, role, String(req.params.id), input.data);
  }));
