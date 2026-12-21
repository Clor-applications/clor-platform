export const ticketActions = {
  REPLY: 'Reply to the client',
  CALL: 'Call the client',
  CHECK_CLIENT: 'Check for a client reply',
  CHECK_ENGINEERING: 'Check with Engineering',
};

export function ticketClock(value) {
  return new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
}

export function ticketDeadline(value) {
  const day = new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  });
  return day + ' · ' + ticketClock(value) + ' IST';
}
