// Local retrieval only. Customer text can select a reply, never supply its wording.
const replies = [
  ['invite', 'invite invited invitation joining link expired resend', 'Could you confirm whether the invitation arrived and whether the link showed an error? Please keep the invitation link private.'],
  ['login', 'login signin password otp authenticator verification locked', 'Which step stops you from signing in? Please share the error wording without including passwords, verification codes or recovery keys.'],
  ['duplicate', 'duplicate duplicated twice double repeated', 'Which item appeared twice, and when did you first notice it? Please leave both entries unchanged while we check.'],
  ['payment', 'payment paid billing charged refund renewal subscription', 'Please share the payment date and the status shown in CLOR. Please leave out card details, bank details and verification codes.'],
  ['export', 'download export exporting excel csv pdf', 'Which report and file format did you choose? Please tell us whether the download failed or the file opened with missing information.'],
  ['reconciliation', 'reconcile reconciled reconciliation reconciling unmatched', 'Which statement period are you reconciling? Is the entry missing from the statement, the bank book or the matching screen? Please leave out bank details.'],
  ['gst', 'gstin gstr einvoice irn', 'Which step shows the problem, and what error appears? Please omit tax identifiers, invoice numbers and customer details.'],
  ['payslip', 'payslip payslips salaryslip salaryslips', 'Which pay period is affected? Is the payslip missing, or is a line on it incorrect? Please omit employee names, IDs and salary figures.'],
  ['stock', 'inventory stock quantityonhand', 'Which stock report and date are you checking? Is the difference in the opening balance, a movement or the closing balance? Please omit item and customer identifiers.'],
  ['attendance', 'attendance punch clock checkin checkout shift', 'Which date and shift were affected, and what time did the attendance screen show? Please omit employee identifiers.'],
]
const fallback = ['general', '', 'Could you share the steps that led to this issue, what you expected and what appeared instead? Please omit private details.']

function terms(text: string) {
  const normalized = text.toLowerCase()
    .replace(/\bcheck[ -](in|out)\b/g, 'check$1')
    .replace(/\b(sign|log)[ -]in\b/g, 'login')
    .replace(/\b(pay|salary)[ -]slip(s?)\b/g, '$1slip$2')
    .replace(/\be[ -]invoice\b/g, 'einvoice')
    .replace(/\bgstr[ -]?(?:1|3b)\b/g, 'gstr')
    .replace(/\bquantity on hand\b/g, 'quantityonhand')
  return new Set(normalized.match(/[a-z]+/g) || [])
}
const index = replies.map(([, words]) => terms(words))
const weights = new Map<string, number>()
for (const words of index) {
  for (const word of words) {
    const count = index.filter(doc => doc.has(word)).length
    weights.set(word, Math.log((index.length + 1) / (count + 1)) + 1)
  }
}

// Cosine similarity with binary term frequencies. Ambiguous requests fall back
// to clarification instead of guessing between equally plausible topics.
export function matchSupportReply(message: string) {
  const input = terms(message.slice(0, 8000))
  const size = (words: Iterable<string>) => [...words].reduce((n, word) => n + (weights.get(word) || 0) ** 2, 0)
  const norm = size(input)
  const scores = index.map((doc, i) => {
    const shared = [...doc].filter(word => input.has(word))
    return { i, score: norm ? size(shared) / Math.sqrt(norm * size(doc)) : 0 }
  }).sort((a, b) => b.score - a.score)
  const [best, next] = scores
  const doubleCharge = (input.has('charged') || input.has('payment')) && (input.has('twice') || input.has('double') || input.has('duplicate'))
  const [key, , text] = doubleCharge ? replies.find(([key]) => key === 'payment')!
    : best.score >= 0.3 && best.score - next.score > 0.1 ? replies[best.i] : fallback
  if (key === 'attendance' && /\b(?:forgot(?:ten)? (?:to )?(?:punch|clock|check)|missed (?:a |my |the )?punch|(?:correct|fix|regulari[sz]e) (?:a |my |the )?(?:missing |missed )?punch)\b/i.test(message.slice(0, 8000))) {
    return { key: 'missedPunch', text: 'In the employee portal, open My days → Ask → Missed punch. Choose the day, enter the actual In time and Out time if applicable, explain why and select Send for review. If unavailable, ask HR. Please omit employee identifiers here.' }
  }
  return { key, text }
}
