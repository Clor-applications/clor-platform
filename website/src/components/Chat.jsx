import React, { useEffect, useRef, useState } from 'react';
import { SendHorizontal, X } from 'lucide-react';
import { firstVisit } from '../firstVisit.js';
import { Link, usePath } from '../router.jsx';
import { NOT_FOUND, routeFor } from '../routes.jsx';
import { SITE, signUpFor } from '../site.js';
import { useProducts } from '../catalogue.js';
import '../styles/chat.css';

/*
 * The chat on every page of clor.in.
 *
 * Answers come from /api/chat (functions/api/chat.js), which knows what the
 * site says and nothing else. A visitor's details are asked for with a short
 * form inside the conversation, never fished out of what they typed, and are
 * sent to the CLOR API as a demo request marked "chat" with the conversation
 * so far (server/src/routes/demoRequests.ts); the team sees it in Ops, Demo
 * requests. Nothing is kept until that form is sent.
 *
 * When the assistant cannot answer (not set up, the day's allowance used, no
 * connection) the conversation says so and offers the form and the sales
 * address, so a visitor is never left with a dead box.
 */
const KEY = 'clor.chat';
const MAX_CHARS = 600;
const HELLO = 'Hello. Ask me about CLOR Books, Payroll, People or Attendance. These are automated answers; when you are ready, start a free trial or request a demo below.';
const STARTERS = ['What does CLOR do?', 'Can I move from Tally?', 'Which biometric readers work?'];
/* Words that mean the visitor wants a person or a price: the answer comes with an offer to leave details. */
const WANTS_TEAM = /\b(pric\w*|cost\w*|quote|quotation|demo|sign\s?up|register|get started|start|try|call\s?back|call me|contact|talk|speak|sales|buy|purchase|subscri\w*|discount|trial|human|person|someone)\b/i;
const EMPTY = { name: '', company: '', contact: '', question: '', website: '' };

function restore() {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(KEY) || 'null');
    if (kept && Array.isArray(kept.messages)) return kept;
  } catch {
    /* Storage blocked or not ours: start fresh. */
  }
  return null;
}

const phoneDigits = (v) => v.replace(/[\s\-().]/g, '').replace(/^(\+91|0091|91(?=\d{10}$)|0(?=\d{10}$))/, '');
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const isPhone = (v) => /^[1-9]\d{9}$/.test(phoneDigits(v));

/*
 * The chat's face: a panda doll drawn here, not a picture or an emoji
 * character, so it can change with the conversation (owner, 7 Dec 2026: a
 * doll of a bird, bear or panda, not a smiley). smile: ready. think: an
 * answer is on its way. grin: details sent. oops: it could not answer.
 */
const MOUTHS = {
  smile: <path d="M30 50 Q33 54 36 50 Q39 54 42 50" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
  grin: (
    <>
      <path d="M30 50 Q36 60 42 50 Z" strokeWidth="1.6" strokeLinejoin="round" />
      <ellipse cx="36" cy="54.6" rx="2.6" ry="1.7" className="nx-face-tongue" />
    </>
  ),
  think: <circle cx="38" cy="52.5" r="2.2" />,
  oops: <path d="M31 54 Q36 49.5 41 54" fill="none" strokeWidth="2.2" strokeLinecap="round" />,
};
const MOOD_LINES = {
  smile: 'Automated answers about our products',
  think: 'Finding that for you',
  grin: 'Details sent. Thank you.',
  oops: 'I cannot answer just now',
};

function Face({ mood = 'smile', className = '' }) {
  return (
    <svg className={`nx-face ${className}`} data-mood={mood} viewBox="0 0 72 72" aria-hidden="true" focusable="false">
      <g className="nx-face-dark">
        <circle cx="15" cy="17" r="11" />
        <circle cx="57" cy="17" r="11" />
      </g>
      <circle cx="15" cy="17" r="5" className="nx-face-ear" />
      <circle cx="57" cy="17" r="5" className="nx-face-ear" />
      <ellipse cx="36" cy="38" rx="30" ry="27" className="nx-face-head" />
      <g className="nx-face-dark">
        <ellipse cx="23" cy="36" rx="8.5" ry="10.5" transform="rotate(-18 23 36)" />
        <ellipse cx="49" cy="36" rx="8.5" ry="10.5" transform="rotate(18 49 36)" />
      </g>
      {mood === 'grin' ? (
        <g className="nx-face-happy">
          <path d="M19.5 37 Q24 31 28.5 37" />
          <path d="M43.5 37 Q48 31 52.5 37" />
        </g>
      ) : (
        <g className="nx-face-eyes">
          <circle cx="24" cy="35" r="4" className="nx-face-white" />
          <circle cx="48" cy="35" r="4" className="nx-face-white" />
          <circle cx="24.6" cy="35.4" r="2.3" />
          <circle cx="47.4" cy="35.4" r="2.3" />
          <circle cx="25.6" cy="34.2" r="0.9" className="nx-face-white" />
          <circle cx="48.4" cy="34.2" r="0.9" className="nx-face-white" />
        </g>
      )}
      <circle cx="13.5" cy="48" r="4" className="nx-face-cheek" />
      <circle cx="58.5" cy="48" r="4" className="nx-face-cheek" />
      <ellipse cx="36" cy="45.5" rx="4" ry="2.8" className="nx-face-dark" />
      <g className="nx-face-mouth">{MOUTHS[mood] || MOUTHS.smile}</g>
    </svg>
  );
}

/** What sales reads: the visitor's question first, then the conversation so far, within the API's 2,000 characters. */
function leadMessage(question, messages) {
  const q = question.trim();
  const talk = transcript(messages);
  if (!q) return talk || undefined;
  if (!talk) return q;
  const room = 2000 - q.length - 30;
  return room > 80 ? `${q}\n\nThe chat before it:\n${talk.length > room ? `…${talk.slice(-room + 1)}` : talk}` : q;
}

/** The conversation as sales will read it, newest kept when it is long. */
function transcript(messages) {
  const text = messages
    .filter((m) => !m.local)
    .map((m) => `${m.role === 'user' ? 'Visitor' : 'CLOR'}: ${m.content}`)
    .join('\n');
  return text.length > 2000 ? `…${text.slice(-1999)}` : text;
}

/** An answer's words, with the site's own page paths made into links. */
function Words({ text }) {
  return text.split(/(\/[a-z0-9][a-z0-9\-/]*)/g).map((part, i) => {
    const path = part.replace(/\/$/, '');
    return i % 2 && routeFor(path) !== NOT_FOUND ? (
      <React.Fragment key={i}>
        <Link href={path}>{path}</Link>
        {part.endsWith('/') ? '/' : ''}
      </React.Fragment>
    ) : (
      part
    );
  });
}

/*
 * The details form, two ways: kind 'demo' (Request a demo: products required)
 * and kind 'enquiry' (Send an enquiry: a question for the team, products
 * optional). Both post to the demo-requests API; an enquiry is marked so in
 * Ops and in the mail to sales.
 */
function Details({ kind, messages, page, onSent, onClose }) {
  const enquiry = kind === 'enquiry';
  const products = useProducts().filter((p) => p.status === 'available');
  const onPage = products.find((p) => page === `/products/${p.slug}`)?.slug;
  const [form, setForm] = useState(EMPTY);
  const [picked, setPicked] = useState(null);
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState('');
  const ref = useRef(null);
  const apps = new Set(picked ?? (onPage ? [onPage] : []));

  useEffect(() => {
    ref.current?.querySelector('input')?.focus();
  }, []);

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors(({ [k]: _gone, ...rest }) => rest);
  };
  const toggle = (slug) => {
    const next = new Set(apps);
    if (next.has(slug)) next.delete(slug);
    else next.add(slug);
    setPicked([...next]);
    if (errors.apps) setErrors(({ apps: _gone, ...rest }) => rest);
  };
  const describe = (k) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `chat-${k}-error` : undefined });

  const submit = async (e) => {
    e.preventDefault();
    setFailed('');
    const contact = form.contact.trim();
    const errs = {};
    if (form.name.trim().length < 2) errs.name = 'Enter your name.';
    if (form.company.trim().length < 2) errs.company = 'Enter your company’s name.';
    if (!contact) errs.contact = 'Enter a work email or a phone number.';
    else if (contact.includes('@') ? !isEmail(contact) : !isPhone(contact)) errs.contact = contact.includes('@') ? 'Enter an email address like name@company.in.' : 'Enter a 10-digit Indian phone number, or an email address.';
    if (enquiry && form.question.trim().length < 3) errs.question = 'Write your question.';
    if (!enquiry && !apps.size) errs.apps = 'Choose at least one product.';
    setErrors(errs);
    const first = ['name', 'company', 'contact', 'question', 'apps'].find((k) => errs[k]);
    if (first) {
      ref.current?.querySelector(first === 'apps' ? 'input[name="apps"]' : `#chat-${first}`)?.focus();
      return;
    }
    const method = contact.includes('@') ? 'email' : 'phone';
    setSending(true);
    try {
      const r = await fetch(`${SITE.apiUrl}/public/demo-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, company: form.company, [method]: contact, website: form.website, apps: [...apps], channel: 'chat', kind: enquiry ? 'enquiry' : undefined, message: leadMessage(enquiry ? form.question : '', messages), source: firstVisit() }),
      });
      const body = await r.json().catch(() => ({}));
      if (r.ok) {
        const explore = typeof body.explore?.url === 'string' && body.explore.url.startsWith(`${SITE.appUrl}/explore?`) ? body.explore.url : '';
        onSent({ kind, name: form.name.trim().split(/\s+/)[0], method, contact, explore: enquiry ? '' : explore });
        return;
      }
      if (r.status === 400 && body.fields) {
        const f = body.fields;
        setErrors({ name: f.name, company: f.company, contact: f.email || f.phone, question: f.message, apps: f.apps });
        return;
      }
      setFailed(r.status === 429 ? `Too many requests came from your connection just now. Wait a few minutes, or write to ${SITE.salesEmail}.` : `We could not send your details. Try again in a minute, or write to ${SITE.salesEmail}.`);
    } catch {
      setFailed(`We could not reach CLOR, so your details were not sent. Check your connection, or write to ${SITE.salesEmail}.`);
    } finally {
      setSending(false);
    }
  };

  return (
    <form ref={ref} className="nx-chat-form" onSubmit={submit} noValidate aria-label="Your details">
      <p className="nx-chat-form-title">{enquiry ? 'Send an enquiry. Ask the team anything about CLOR; they reply within one working day.' : 'Request a demo. Leave your details and the team will get in touch within one working day.'}</p>
      <div className="nx-chat-field">
        <label htmlFor="chat-name">Your name</label>
        <input id="chat-name" name="name" autoComplete="name" maxLength={120} value={form.name} onChange={set('name')} {...describe('name')} />
        {errors.name ? <span className="nx-chat-error" id="chat-name-error">{errors.name}</span> : null}
      </div>
      <div className="nx-chat-field">
        <label htmlFor="chat-company">Company</label>
        <input id="chat-company" name="organization" autoComplete="organization" maxLength={160} value={form.company} onChange={set('company')} {...describe('company')} />
        {errors.company ? <span className="nx-chat-error" id="chat-company-error">{errors.company}</span> : null}
      </div>
      <div className="nx-chat-field">
        <label htmlFor="chat-contact">Work email or phone</label>
        <input id="chat-contact" name="contact" autoComplete="email" spellCheck={false} maxLength={200} value={form.contact} onChange={set('contact')} {...describe('contact')} />
        {errors.contact ? <span className="nx-chat-error" id="chat-contact-error">{errors.contact}</span> : null}
      </div>
      {enquiry ? (
        <div className="nx-chat-field">
          <label htmlFor="chat-question">Your question</label>
          <textarea id="chat-question" name="question" rows={3} maxLength={1200} value={form.question} onChange={set('question')} {...describe('question')} />
          {errors.question ? <span className="nx-chat-error" id="chat-question-error">{errors.question}</span> : null}
        </div>
      ) : null}
      <fieldset className="nx-chat-field nx-chat-picks" aria-describedby={errors.apps ? 'chat-apps-error' : undefined}>
        <legend>{enquiry ? 'About a product (optional)' : 'Products you are interested in'}</legend>
        <div>
          {products.map((p) => (
            <label key={p.slug}>
              <input type="checkbox" name="apps" value={p.slug} checked={apps.has(p.slug)} onChange={() => toggle(p.slug)} />
              <span>{p.name}</span>
            </label>
          ))}
        </div>
        {errors.apps ? <span className="nx-chat-error" id="chat-apps-error">{errors.apps}</span> : null}
      </fieldset>
      {/* For bots: people never see it. */}
      <div className="trap" aria-hidden="true">
        <label htmlFor="chat-website">Leave this empty</label>
        <input id="chat-website" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
      </div>
      {failed ? <p className="nx-chat-error" role="alert">{failed}</p> : null}
      <div className="nx-chat-form-actions">
        <button type="submit" className="nx-chat-primary" disabled={sending}>{sending ? 'Sending…' : enquiry ? 'Send enquiry' : 'Request a demo'}</button>
        <button type="button" className="nx-chat-quiet" onClick={onClose}>Not now</button>
      </div>
      <p className="nx-chat-small">
        We keep these details and this conversation to reply to you, and use them for nothing else. See the <Link href="/legal/privacy">privacy notice</Link>.
      </p>
    </form>
  );
}

export default function Chat() {
  const page = usePath();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState(null);
  const launcher = useRef(null);
  const input = useRef(null);
  const end = useRef(null);
  const wasOpen = useRef(false);

  /* A reload or a new page in the same tab keeps the conversation; closing the tab forgets it. */
  useEffect(() => {
    const kept = restore();
    if (!kept) return;
    setMessages(kept.messages);
    setSent(kept.sent || null);
  }, []);
  useEffect(() => {
    try {
      if (messages.length || sent) window.sessionStorage.setItem(KEY, JSON.stringify({ messages, sent }));
    } catch {
      /* Storage blocked: the conversation lasts until the page is left. */
    }
  }, [messages, sent]);

  useEffect(() => {
    if (open) input.current?.focus();
    else if (wasOpen.current) launcher.current?.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (open) end.current?.scrollIntoView({ block: 'end' });
  }, [open, messages, busy, asking, sent]);

  const asked = messages.filter((m) => m.role === 'user').length;
  const canOffer = !sent && !asking;

  const send = async (text) => {
    const content = text.trim().slice(0, MAX_CHARS);
    if (!content || busy) return;
    const next = [...messages, { role: 'user', content }];
    setMessages(next);
    setDraft('');
    setBusy(true);
    const add = (m) => setMessages((list) => [...list, m]);
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next.filter((m) => !m.local).map(({ role, content: c }) => ({ role, content: c })), page }),
      });
      const body = await r.json().catch(() => ({}));
      if (r.ok && typeof body.text === 'string' && body.text) {
        add({ role: 'assistant', content: body.text, offer: canOffer && (WANTS_TEAM.test(content) || asked + 1 >= 2) });
      } else if (body.code === 'RATE_LIMITED') {
        add({ role: 'assistant', local: true, content: 'That is a lot of questions in a short time. Give me a few minutes, or request a demo below and the team will reply.', offer: canOffer });
      } else {
        add({ role: 'assistant', local: true, content: `I cannot answer just now. Request a demo below and the team will reply, or write to ${SITE.salesEmail}.`, offer: canOffer });
      }
    } catch {
      add({ role: 'assistant', local: true, content: `I could not reach CLOR. Check your connection and ask again, or write to ${SITE.salesEmail}.`, offer: canOffer });
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  const onKey = (e) => {
    if (e.key === 'Escape') setOpen(false);
  };
  const full = asked >= 12;
  /* Sign-up opens with the product of the page the visitor is on, when it is one that can be bought. */
  const onProduct = useProducts().find((p) => p.status === 'available' && page === `/products/${p.slug}`)?.slug;
  const signUp = signUpFor(onProduct);
  const mood = busy ? 'think' : messages[messages.length - 1]?.local ? 'oops' : sent ? 'grin' : 'smile';

  return (
    <div className="nx-chat" data-open={open || undefined} onKeyDown={onKey}>
      {open ? (
        <section className="nx-chat-panel" role="dialog" aria-label="Ask CLOR">
          <Face mood={mood} className="nx-chat-buddy" />
          <span className="nx-chat-paws" aria-hidden="true"><i /><i /></span>
          <div className="nx-chat-body">
          <header className="nx-chat-head">
            <div>
              <h2>Ask CLOR</h2>
              <p key={mood}>{MOOD_LINES[mood]}</p>
            </div>
            <button type="button" className="nx-chat-close" aria-label="Close chat" onClick={() => setOpen(false)}>
              <X size={20} aria-hidden="true" />
            </button>
          </header>
          <div className="nx-chat-thread" role="log" aria-live="polite" aria-label="Conversation" tabIndex={0}>
            <p className="nx-chat-msg" data-from="assistant">{HELLO}</p>
            {messages.map((m, i) => (
              <React.Fragment key={i}>
                <p className="nx-chat-msg" data-from={m.role}>
                  {m.role === 'assistant' ? <Words text={m.content} /> : m.content}
                </p>
                {m.offer && canOffer && i === messages.length - 1 ? (
                  <div className="nx-chat-next">
                    <a className="nx-chat-offer" data-kind="trial" href={signUp}>
                      Start free trial
                    </a>
                    <button type="button" className="nx-chat-offer" onClick={() => setAsking('demo')}>
                      Request a demo
                    </button>
                    <button type="button" className="nx-chat-offer" data-kind="enquiry" onClick={() => setAsking('enquiry')}>
                      Send an enquiry
                    </button>
                  </div>
                ) : null}
              </React.Fragment>
            ))}
            {busy ? (
              <p className="nx-chat-msg nx-chat-wait" data-from="assistant">
                <span className="sr-only">Writing an answer</span>
                <i aria-hidden="true" />
                <i aria-hidden="true" />
                <i aria-hidden="true" />
              </p>
            ) : null}
            {!asked && !asking && !sent ? (
              <div className="nx-chat-starters">
                {STARTERS.map((s) => (
                  <button type="button" key={s} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            ) : null}
            {asking ? <Details key={asking} kind={asking} messages={messages} page={page} onClose={() => setAsking(false)} onSent={(d) => { setSent(d); setAsking(false); }} /> : null}
            {sent ? (
              <div className="nx-chat-msg nx-chat-thanks" data-from="assistant" role="status">
                Thank you{sent.name ? `, ${sent.name}` : ''}. {sent.kind === 'enquiry' ? 'We have your enquiry.' : ''} Someone from the CLOR team will {sent.method === 'email' ? 'email' : 'call'} you at {sent.contact} within one working day.
                {sent.explore ? (
                  <>
                    {' '}Until then, <a href={sent.explore}>look around CLOR with a sample company</a>; the link is in your email too.
                  </>
                ) : null}
              </div>
            ) : null}
            <div ref={end} />
          </div>
          <form
            className="nx-chat-ask"
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <label htmlFor="chat-ask" className="sr-only">Your question</label>
            <input id="chat-ask" ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={MAX_CHARS} placeholder={full ? 'Leave your details to carry on' : 'Type your question'} autoComplete="off" disabled={full} />
            <button type="submit" aria-label="Send" disabled={busy || full || !draft.trim()}>
              <SendHorizontal size={18} aria-hidden="true" />
            </button>
          </form>
          {asking ? null : (
            <p className="nx-chat-team">
              <a href={signUp}>Start free trial</a>
              {sent ? null : (
                <>
                  <button type="button" onClick={() => setAsking('demo')}>
                    Request a demo
                  </button>
                  <button type="button" onClick={() => setAsking('enquiry')}>
                    Enquiry
                  </button>
                </>
              )}
            </p>
          )}
          </div>
        </section>
      ) : null}
      <button ref={launcher} type="button" className="nx-chat-launch" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? <span className="sr-only">Close chat</span> : <span className="nx-chat-tag">Ask CLOR</span>}
        {open ? <X size={22} aria-hidden="true" /> : <Face />}
      </button>
    </div>
  );
}
