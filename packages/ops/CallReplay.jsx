import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { confirmDialog } from '@ui/components/ui/notify';
import { opsTranscribeCall, opsCalls, opsAttachCall, opsAccessCall } from './api';
import { Err, Loading, errorWords, when } from './kit';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';

function audioData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read that audio file.'));
    reader.readAsDataURL(file);
  });
}

export function CallReplay({ ticket }) {
  const [open, setOpen] = useState(false);
  return <div className="grid gap-2">
    <button type="button" aria-expanded={open} className={quiet + ' justify-self-start'} onClick={() => setOpen(!open)}>
      {open ? 'Close recordings' : ticket.calls === 'enabled' ? 'Calls Replay' : 'Manage recordings · replay paused'}
    </button>
    {open && <Recordings ticket={ticket} />}
  </div>;
}

function Recordings({ ticket }) {
  const { data, loading, refreshing, reload, error } = useRequest(() => opsCalls(ticket.id), [ticket.id]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [player, setPlayer] = useState(null);
  const [consent, setConsent] = useState(false);
  const [transcriptionConsent, setTranscriptionConsent] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [generated, setGenerated] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  function resetConsent() {
    setTranscript('');
    setGenerated(false);
    setReviewed(false);
    setConsent(false);
    setTranscriptionConsent(false);
  }
  const enabled = ticket.calls === 'enabled';
  async function transcribe(form) {
    if (busy || !enabled || !consent || !transcriptionConsent || transcript) return;
    const file = form.elements.audio.files[0];
    const reference = form.elements.reference.value.trim();
    if (!file?.size || file.size > 4194304) return setProblem('Choose an audio file up to 4 MB.');
    if (reference.length < 3) return setProblem('Enter the consent reference before transcribing.');
    setBusy(true);
    setProblem('');
    try {
      const result = await opsTranscribeCall(ticket.id, { audio: await audioData(file), consent, transcriptionConsent, reference });
      setTranscript(result.transcript);
      setGenerated(true);
      setReviewed(false);
    } catch (e) { setProblem(errorWords(e, 'transcribe this recording')); }
    finally { setBusy(false); }
  }
  async function upload(event) {
    event.preventDefault();
    if (busy || !consent || !enabled || (generated && transcript && !reviewed)) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = form.elements.audio.files[0];
    if (!file?.size || file.size > 4194304) return setProblem('Choose an audio file up to 4 MB.');
    setProblem('');
    setBusy(true);
    try {
      await opsAttachCall(ticket.id, {
        recordedAt: new Date(fields.get('date') + ':00+05:30').toISOString(), consent,
        reference: fields.get('reference'), transcript: fields.get('transcript'), audio: await audioData(file),
      });
      form.reset();
      resetConsent();
      reload();
    } catch (e) { setProblem(errorWords(e, 'attach this recording')); }
    finally { setBusy(false); }
  }
  async function access(row, remove) {
    if (busy) return;
    if (remove && !await confirmDialog({ title: 'Remove this recording?', message: 'The audio, consent reference and transcript will be deleted permanently.', confirmLabel: 'Remove recording', tone: 'danger' })) return;
    setBusy(true);
    setProblem('');
    setPlayer(null);
    try {
      const result = await opsAccessCall(ticket.id, row.id, remove);
      if (remove) reload();
      else setPlayer({ ...result, id: row.id });
    } catch (e) { setProblem(errorWords(e, 'access this recording')); }
    finally { setBusy(false); }
  }

  return <section aria-label="Ticket recordings" className="grid gap-3">
    <p className="ws-item-sub">Staff only · Access is logged · Recordings expire 30 days after the call.</p>
    {loading && <Loading />}
    <Err>{problem || (error && errorWords(error, 'load recordings'))}</Err>
    {!error && !data?.length && !loading && <p>No recordings on this ticket.</p>}
    {!error && data?.map(row => <div className="grid gap-2" key={row.id}>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{when(row.recordedAt)}</strong>
        <span className="ws-item-sub">Expires {when(row.expiresAt)}</span>
        {enabled && <button type="button" className={quiet} disabled={busy || refreshing} onClick={() => player?.id === row.id ? setPlayer(null) : access(row, false)}>
          {player?.id === row.id ? 'Close player' : 'Replay'}
        </button>}
        <button type="button" className={quiet} disabled={busy || refreshing} onClick={() => access(row, true)}>Remove recording</button>
      </div>
      {enabled && player?.id === row.id && <>
        <audio aria-label="Call recording" className="w-full" controls preload="metadata" src={'data:' + player.mime + ';base64,' + player.audio} />
        <p className="ws-item-sub">Consent reference · {player.reference}</p>
        {player.transcript && <details><summary>Provided transcript</summary><p className="whitespace-pre-wrap break-words">{player.transcript}</p></details>}
      </>}
    </div>)}
    {enabled && <details>
      <summary>Attach a consented recording</summary>
      <form onSubmit={upload} className="grid gap-3 mt-3">
        <fieldset disabled={busy} className="grid gap-3">
        <label className="grid">WAV, MP3 or Ogg · up to 4 MB<input name="audio" type="file" accept=".wav,.mp3,.ogg" onChange={resetConsent} required /></label>
        <label className="grid">Recorded at (IST)<input className="ui-input" name="date" type="datetime-local" required /></label>
        <label className="grid">Consent reference<input className="ui-input" name="reference" minLength={3} maxLength={120} required /></label>
        <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} required /> I verified consent to record, store and replay this call for support.</label>
        {ticket.transcription && !transcript && <>
          <label><input type="checkbox" checked={transcriptionConsent} onChange={e => setTranscriptionConsent(e.target.checked)} /> I verified consent for local transcription.</label>
          <button type="button" className={quiet + ' justify-self-start'} disabled={!consent || !transcriptionConsent || busy}
            onClick={e => transcribe(e.currentTarget.form)}>Generate transcript</button>
          <span className="ws-item-sub">Up to five minutes. Review the draft before attaching it.</span>
        </>}
        <label className="grid">Redacted transcript (optional)<textarea className="ui-input" name="transcript" maxLength={12000} rows={generated ? 6 : 2}
          value={transcript} onChange={e => { setTranscript(e.target.value); setReviewed(false); }} /></label>
        {generated && transcript && <label><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} /> I checked the transcript for accuracy and removed sensitive details.</label>}
        <button type="submit" className="ws-btn ws-btn--primary justify-self-start" disabled={!consent || busy || Boolean(generated && transcript && !reviewed)}>{busy ? 'Working…' : 'Attach recording'}</button>
        </fieldset>
      </form>
    </details>}
  </section>;
}
