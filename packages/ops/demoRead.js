// Stop waiting for an unanswered read. Late results cannot replace a newer
// review. Never use this for saving a quote, granting access or starting a plan.
export async function demoRead(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('The check took too long. Check your connection and try again.')), 30_000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}
