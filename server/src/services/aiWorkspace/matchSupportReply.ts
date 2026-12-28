// Local retrieval only. Customer text can select a reply, never supply its wording.
const replies = [
  ['invite', 'invite invited invitation joining link expired resend', 'Could you confirm whether the invitation arrived and whether the link showed an error? Please keep the invitation link private.'],
  ['login', 'login signin password otp authenticator verification locked', 'Which step stops you from signing in? Please share the error wording without including passwords, verification codes or recovery keys.'],
  ['duplicate', 'duplicate duplicated twice double repeated', 'Which item appeared twice, and when did you first notice it? Please leave both entries unchanged while we check.'],
  ['payment', 'payment paid billing charged refund renewal subscription', 'Please share the payment date and the status shown in CLOR. Please leave out card details, bank details and verification codes.'],
  ['export', 'download export exporting excel csv pdf', 'Which report and file format did you choose? Please tell us whether the download failed or the file opened with missing information.'],
  ['attendance', 'attendance punch clock checkin checkout shift', 'Which date and shift were affected, and what time did the attendance screen show? Please omit employee identifiers.'],
]
const fallback = ['general', '', 'Could you share the steps that led to this issue, what you expected and what appeared instead? Please omit private details.']

function terms(text: string) {
  return new Set(text.toLowerCase().replace(/\b(sign|log)[ -]in\b/g, 'login').match(/[a-z]+/g) || [])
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
  return { key, text }
}
