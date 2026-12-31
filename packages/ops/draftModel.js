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
    return await Promise.race([
      fn(controller.signal),
      new Promise(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve(null); }, ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function deviceQuestion(loadGuide) {
  const model = globalThis.LanguageModel;
  if (!model || await limited(() => model.availability(), 1000) !== 'available') return null;
  // Do not swallow staff access, consent or stale record errors.
  const { guide } = await loadGuide();
  if (!guide) return null;
  return limited(signal => compose(model, guide, signal), 6500);
}
