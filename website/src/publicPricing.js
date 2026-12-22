const amount = value => Number.isSafeInteger(value) && value >= 0;
const validPrice = price => price == null || (amount(price.basePrice) && amount(price.extraUnitPrice));

function validPlan(plan) {
  return typeof plan?.code === 'string' && plan.code && typeof plan.name === 'string' &&
    Array.isArray(plan.apps) && plan.apps.length && plan.apps.every(app => typeof app === 'string') &&
    (plan.monthly || plan.yearly) && validPrice(plan.monthly) && validPrice(plan.yearly);
}

// An archived price list is an explicit answer. A missing route or a proxy error is not.
export async function readPublicPricing(response) {
  const body = await response.json();
  if (response.status === 404 && body?.code === 'NO_PRICE_BOOK') return null;
  if (!response.ok || !Array.isArray(body?.plans) || typeof body.gst?.note !== 'string' || !body.plans.every(validPlan)) {
    throw new Error('Could not confirm the current prices.');
  }
  return body;
}
