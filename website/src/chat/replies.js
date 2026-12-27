import { findArticle } from '../../../packages/platform/clorKnowledge.js';
import { SITE } from '../site.js';

const privacyNotice = 'Please keep personal and sign-in details out of chat. For account help, email ' + SITE.supportEmail + '. For a callback, use the enquiry form below.';
export const handoff = 'I couldn’t verify that from CLOR’s published information. Send an enquiry below or write to ' + SITE.salesEmail + '.';
export const withSource = article => article.text + (article.path === '/' ? ' See /demo.' : ' See ' + article.path + '.');

// Discard likely contact details and secrets before they enter session storage or a lead transcript.
export const privateQuestion = question =>
  /\b(otp|password|aadhaar|pan number|card number|bank details)\b|(?:\d[ -]?){9,}|[^\s@]+@[^\s@]+\.\S+/i.test(question);

// Do not depend on a model or on Pages Functions being reachable for common questions.
export function directReply(question) {
  if (/^(hello|hi|hey|namaste|good (morning|afternoon|evening))[\s!.]*$/i.test(question)) {
    return 'Hello! What would you like to do with CLOR? I can help with accounting, payroll, HR and attendance. See /products.';
  }
  if (/^(thanks|thank you|ok|okay)[\s!.]*$/i.test(question)) return 'You’re welcome. Ask me another CLOR question any time.';
  if (privateQuestion(question)) {
    return privacyNotice;
  }
  if (/\btrial balance\b/i.test(question)) return null;
  const article = findArticle(question);
  if (!article) return null;
  // Keep detailed questions about a named product for the full site index.
  if (/^CLOR (Books|People|Payroll|Attendance)$/.test(article.title) &&
      !/^(?:i|we) (?:want|need|am looking for|are looking for)\b/i.test(question) &&
      !/^(?:(?:tell me about|what (?:is|does)|explain|show me|about)\s+)?(?:clor\s+)?(?:books|people|payroll|attendance)(?: do| features)?[?.! ]*$/i.test(question)) return null;
  return withSource(article);
}

export function appendQuestion(messages, content) {
  const question = privateQuestion(content)
    ? { role: 'user', local: true, content: '[Private question hidden]' }
    : { role: 'user', content };
  return [...messages.slice(-22), question];
}

export async function askSite(messages, page) {
  const content = messages.at(-1).content;
  if (messages.at(-1).local) return { local: true, content: privacyNotice };
  const direct = directReply(content);
  if (direct) return { content: direct };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        messages: messages.filter(m => !m.local).slice(-8).map(({ role, content }) => ({ role, content })),
        page,
      }),
    });
    const body = await response.json();
    if (response.ok && typeof body?.text === 'string' && body.text.trim()) return { content: body.text, topic: body.topic };
    if (body?.code === 'RATE_LIMITED') return { local: true, content: 'Please try again in a few minutes, or send an enquiry below.' };
  } catch {
    // A slow edge, offline browser or a static-only preview can still show the contact route.
  } finally {
    clearTimeout(timer);
  }
  return { local: true, content: 'I couldn’t reach the full CLOR guide. Try again or email ' + SITE.salesEmail + '.' };
}
