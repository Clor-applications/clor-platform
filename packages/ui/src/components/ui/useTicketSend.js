import { useRef, useState } from 'react';

export const closeTicketPrompt = {
  title: 'Close before checking?',
  message: 'CLOR may already have saved your message. Closing removes the retry option. Check the ticket history in Support before sending again.',
  confirmLabel: 'Close anyway', cancelLabel: 'Stay here', stayFirst: true,
};

// Keep one in-memory receipt for an uncertain send. Do not store customer
// text, screenshots or phone numbers in the browser after the form closes.
export function useTicketSend() {
  const [retry, setRetry] = useState(null);
  const active = useRef(false);
  const send = async (fields, post) => {
    if (active.current) throw new Error('Wait for the current message to finish.');
    const attempt = retry || { ...fields, submissionId: crypto.randomUUID() };
    active.current = true;
    try {
      const result = await post(attempt);
      if (!(result?.ticket ?? result)?.id) throw new Error('Missing ticket confirmation.');
      setRetry(null);
      return result;
    } catch (error) {
      if ((error?.status >= 400 && error.status < 500 && error.status !== 408) || error?.code === 'PAYMENT_TICKET_EXISTS') {
        // A refusal during a retry does not prove the first send failed.
        if (!retry || error.status === 409) setRetry(null);
        throw error;
      }
      setRetry(attempt);
      if (attempt.result) throw new Error('We could not confirm your result. Retry the same result here to check whether it was saved.');
      throw new Error('We could not confirm the save. Retry the same message here. If it was saved, CLOR will show it without sending it again.');
    } finally {
      active.current = false;
    }
  };
  return { retry, send, reset: () => setRetry(null) };
}
