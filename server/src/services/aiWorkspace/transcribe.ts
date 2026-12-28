import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { DraftError } from './support.js';
import { type Ticket, decodeRecording, maskContacts, recording, requireChannel } from './communications.js';

export const transcriptInput = recording.pick({ consent: true, reference: true, audio: true }).extend({
  transcriptionConsent: z.literal(true),
}).strict();

function config() {
  const ffmpeg = process.env.OPS_FFMPEG_PATH;
  const whisper = process.env.OPS_WHISPER_PATH;
  const model = process.env.OPS_WHISPER_MODEL;
  return ffmpeg && whisper && model && [ffmpeg, whisper, model].every(isAbsolute) ? { ffmpeg, whisper, model } : null;
}

export const transcriptionConfigured = () => Boolean(config());

function run(file: string, args: string[], cwd: string, input?: Buffer) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(file, args, {
      cwd, env: { LANG: 'C', HOME: cwd, TMPDIR: cwd }, timeout: 45000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
    }, (error, stdout) => error ? reject(error) : resolve(stdout.trim()));
    child.stdin?.on('error', () => { /* Completion is reported by execFile. */ });
    child.stdin?.end(input);
  });
}

let busy = false;
export async function previewTranscript(scope: Ticket, operator: string, input: z.infer<typeof transcriptInput>) {
  await requireChannel('opsCalls');
  const paths = config();
  if (!paths) throw new DraftError(409, 'Local transcription is unavailable.');
  const { bytes, mime } = decodeRecording(input.audio);
  if (busy) throw new DraftError(429, 'Another recording is being transcribed. Try again shortly.');
  busy = true;
  try {
    await db.operatorAuditEvent.create({ data: { operatorUserId: operator, action: 'CALL_TRANSCRIPTION_CONSENT_ATTESTED',
      targetAccountId: scope.accountId, detail: { ticketId: scope.ticketId } } });
    const dir = await mkdtemp(join(tmpdir(), 'ops-speech-'));
    try {
      const wave = join(dir, 'speech.wav');
      const format = mime === 'audio/wav' ? 'wav' : mime === 'audio/mpeg' ? 'mp3' : 'ogg';
      await run(paths.ffmpeg, ['-nostdin', '-loglevel', 'error', '-xerror', '-protocol_whitelist', 'pipe', '-f', format,
        '-i', 'pipe:0', '-map', '0:a:0', '-map_metadata', '-1', '-t', '301', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wave], dir, bytes);
      if ((await stat(wave)).size > 300 * 32000 + 128) throw new DraftError(400, 'For a transcript, choose a clip up to five minutes.');
      const text = await run(paths.whisper, ['-ng', '-np', '-nt', '-l', 'auto', '-m', paths.model, '-f', wave], dir);
      if (!text || text.length > 12000) throw new DraftError(422, 'No usable transcript. Review the audio and enter text manually.');
      await requireChannel('opsCalls');
      return { transcript: maskContacts(text) };
    } catch (error) {
      if (error instanceof DraftError) throw error;
      throw new DraftError(422, 'Could not transcribe this clip locally. Check the audio and server configuration.');
    } finally { await rm(dir, { recursive: true, force: true }); }
  } finally { busy = false; }
}
