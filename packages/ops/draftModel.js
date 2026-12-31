// No model download or remote inference. Never pass a row, transcript or
// invoice to the session. Approval and the assembled draft stay on the server.
async function compose(model, { instruction, example }, signal) {
  const session = await model.create({
    signal,
    initialPrompts: [{ role: 'system', content:
      'Write one concise English question for a business customer. Use the example for meaning. ' +
      'Return only the question. No greetings, names, dates, prices, links or promises.' }],
  });
  try {
    if (signal.aborted) return null;
    const answer = await session.prompt(instruction + '. Example: ' + example, { signal });
    const text = typeof answer === 'string' && answer.trim();
    return text && /^[A-Z][A-Za-z ,’-]{12,145}\?$/.test(text) ? text : null;
  } finally {
    session.destroy();
  }
}

async function limited(fn, ms) {
  const controller = new AbortController();
  let timer;
  try {
    const value = await Promise.race([
      fn(controller.signal),
      new Promise(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve(null); }, ms);
      }),
    ]);
    return controller.signal.aborted ? { error: 'timeout' } : { value };
  } catch {
    return { error: controller.signal.aborted ? 'timeout' : 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

export async function modelReadiness() {
  const model = globalThis.LanguageModel;
  if (typeof model?.availability !== 'function' || typeof model.create !== 'function') return 'unsupported';
  const { value, error } = await limited(() => model.availability(), 1000);
  if (error === 'timeout') return 'check-timeout';
  return ['available', 'downloadable', 'downloading', 'unavailable'].includes(value) ? value : 'check-failed';
}

export async function deviceQuestion(loadGuide) {
  const readiness = await modelReadiness();
  if (readiness !== 'available') return { readiness, reason: readiness };
  // Do not swallow staff access, consent or stale record errors.
  const { guide } = await loadGuide();
  if (!guide) return { readiness, reason: 'override' };
  const { value, error } = await limited(signal => compose(globalThis.LanguageModel, guide, signal), 6500);
  return value ? { readiness, question: value } : { readiness, reason: error || 'invalid' };
}

// Fixed Sales example only. Mirror the server's billing-cycle check so arbitrary
// model output cannot appear as a successful sample. No guide or preview request.
export async function testDeviceModel() {
  const result = await deviceQuestion(() => ({ guide: {
    instruction: 'ask if the recipient prefers monthly or annual billing',
    example: 'Would you prefer monthly or annual billing?',
  } }));
  if (!result.question || /^(?:Do|Would) you prefer monthly or (?:annual|yearly) billing\?$/.test(result.question)) return result;
  return { readiness: result.readiness, reason: 'invalid' };
}
