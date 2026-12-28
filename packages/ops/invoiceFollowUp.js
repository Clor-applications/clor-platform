export const paymentCheck = 'A payment link exists. Check with Finance before asking the client to pay again.';

/** Whole days past the due date, by the Indian calendar; 0 when not late. */
export const daysLate = (dueDate, now = Date.now()) => {
  if (!dueDate) return 0;
  const istDay = (t) => Math.floor((new Date(t).getTime() + 330 * 60000) / 86400000);
  return Math.max(0, istDay(now) - istDay(dueDate));
};
