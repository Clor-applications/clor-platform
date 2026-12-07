/*
 * POST /api/chat on clor.in: the site chat's answers (src/components/Chat.jsx).
 *
 * Runs on Cloudflare Pages beside the static site, on the free Workers AI
 * allowance (binding AI in wrangler.toml), the way the Console's release
 * explanations do. Nothing is stored here: a visitor's details are kept only
 * when they send the form in the chat, which posts to the CLOR API as a demo
 * request (server/src/routes/demoRequests.ts).
 *
 * Only the site's own pages may call it, each address is limited, and every
 * failure answers with a code the chat turns into "leave your details".
 */
import { answer, overLimit } from '../../src/chat/assistant.js';

const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** The page that sent it is one of this site's own. */
function sameSite(request) {
  try {
    return new URL(request.headers.get('Origin')).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export async function onRequestPost({ request, env }) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.', code: 'FORBIDDEN' }, 403);
  if (!(request.headers.get('Content-Type') || '').includes('application/json')) return reply({ error: 'Send JSON.', code: 'INVALID' }, 415);
  if (Number(request.headers.get('Content-Length')) > 40_000) return reply({ error: 'That is too long.', code: 'INVALID' }, 413);
  let body;
  try {
    body = await request.json();
  } catch {
    return reply({ error: 'That message could not be read.', code: 'INVALID' }, 400);
  }
  try {
    if (await overLimit(globalThis.caches?.default, request.headers.get('CF-Connecting-IP'))) {
      return reply({ error: 'Too many messages just now. Try again in a few minutes.', code: 'RATE_LIMITED' }, 429);
    }
  } catch {
    /* The counter failing must not stop an answer. */
  }
  const out = await answer({ ai: env.AI, messages: body?.messages, page: body?.page });
  return reply(out.body, out.status);
}

export const onRequest = () => reply({ error: 'Not found.' }, 404);
