// The provider boundary accepts a fixed task only. No prompt, customer text,
// record ID, email, amount or business metric can be forwarded by the caller.
export const tasks = {
  intro: ['ask what time works for a product demo', 'What time would work for a short demo?',
    /^What time (?:works|would work)(?: for you)? for a (?:(?:short|product) )?demo\?$/],
  follow: ['ask if the recipient has questions about the demo', 'Do you have any questions after the demo?',
    /^Do you have any questions (?:about|after|following) the demo\?$/],
  // The sender is CLOR. Allow a status enquiry only, never a request for
  // money, proof or the status of the sender's own payment.
  payment: ['ask the recipient to confirm their payment status using the words "your payment status"',
    'Could you please confirm the payment status?',
    /^(?:Can|Could|Would) you (?:please )?(?:confirm|check) (?:(?:your|the) payment status|the status of (?:your|the) payment)\?$/],
  contacted: ['ask if a short demo would still be helpful', 'Are you still interested in a demo?',
    /^(?:Would a (?:short )?demo still be (?:useful|helpful)|Are you still interested in a demo)\?$/],
  products: ['ask which CLOR products should be included in the quote', 'Which CLOR products should the quote cover?',
    /^Which (?:CLOR )?products (?:should (?:we include in the quote|the quote (?:cover|include)|be (?:listed|included) in the quote)|would you like (?:included )?in the quote)\?$/],
  seats: ['ask how many users need access to CLOR', 'How many people will need access?',
    /^How many (?:people|users|team members) (?:will |would )?need access(?: to CLOR)?\?$/],
  cycle: ['ask if the recipient prefers monthly or annual billing', 'Would you prefer monthly or annual billing?',
    /^(?:Do|Would) you prefer monthly or (?:annual|yearly) billing\?$/],
  quoteNeeds: ['ask whether there are any other requirements for the quote', 'Are there any other requirements for the quote?',
    /^(?:Are there any (?:other|additional|specific) requirements for (?:the|this) quote|Do you have any (?:other|additional|specific) requirements for (?:the|this) quote)\?$/],
  origin: ['ask which software the recipient is moving from', 'Which software are you moving from?',
    /^(?:Which|What) (?:software|system) are you (?:moving|switching|migrating) from\?$/],
  history: ['ask if the recipient needs opening balances or the full transaction history', 'Do you need opening balances or the full transaction history?',
    /^(?:Do you (?:need|want)|Would you (?:like|prefer)) (?:just )?opening balances(?: only)? or (?:the |your )?full transaction history\?$/],
  vouchers: ['ask which voucher types and dates you need to move', 'Which voucher types and dates do you need to move?',
    /^(?:Which|What) voucher types and (?:dates|date range) do you need (?:for the move|to move|to migrate)\?$/],
  migrationDate: ['ask when the recipient plans to switch', 'When do you plan to switch?',
    /^When (?:do you plan|are you planning|would you like) to (?:switch|move|migrate)(?: to CLOR)?\?$/],
  enquiry: ['ask which part of the workflow the recipient would like us to check', 'Which part of the workflow would you like us to check?',
    /^Which part of the workflow would you like us to (?:check|review)\?$/],
  reminder: ['ask if the recipient has questions about this invoice', 'Do you have any questions about this invoice?',
    /^Do you have any questions (?:about|regarding) (?:this|the) invoice\?$/],
  incidents: ['check the oldest unresolved critical alert first', 'Check the oldest unresolved critical alert first.',
    /^(?:Check|Review) the oldest unresolved critical alert first\.$/],
  support: ['Start with Check and keep the phrase oldest urgent support ticket.', 'Check which urgent support ticket has waited the longest.',
    /^(?:Check|Review) (?:the oldest urgent support ticket(?: first)?|which urgent support ticket has waited the longest)\.$/],
  reviews: ['Start with Check and keep the phrase payments awaiting review.', 'Resolve payment reviews before following up on invoices.',
    /^(?:(?:Check|Review) payments awaiting review|Resolve payment reviews before following up on invoices)\.$/],
  leads: ['Check the oldest sales enquiry that needs a follow-up', 'Check the oldest sales follow-ups first.',
    /^(?:Find|Review|Check) the oldest sales (?:enquiry with (?:a )?pending follow-up|follow-ups first)\.$/],
  invoices: ['Check whether overdue invoices have already been paid. Start with Check.', 'Check overdue invoices before requesting payment.',
    /^(?:Check|Verify) (?:whether overdue invoices have already been paid|overdue invoices before requesting payment)\.$/],
} as const;

export type Task = keyof typeof tasks;
export const questionTasks = ['intro', 'contacted', 'follow', 'payment', 'products', 'seats', 'cycle', 'quoteNeeds', 'origin', 'history', 'vouchers', 'migrationDate', 'enquiry', 'reminder'] as const;
export type QuestionTask = typeof questionTasks[number];

export const isQuestion = (task: Task) => questionTasks.some(key => key === task);

// Match the entire sentence. A keyword alone cannot rule out a second action.
export function validWording(task: Task, text: string) {
  return typeof text === 'string' && text.length <= 147 && tasks[task][2].test(text);
}
