import { useEffect, useRef, useState } from 'react';

/**
 * "Copy" as a word beside a number people often need elsewhere: a GSTIN, a PAN, an employee ID
 * (owner's style pick, 17 Nov 2026). Says "Copied" for a moment after. Where the browser refuses
 * the clipboard it selects the number instead, so Ctrl+C still works.
 * Round 61 "copyvalue" A briefly made it an icon only; the owner settled the conflict on 19 Nov
 * 2026 (DESIGN.md "Pick conflicts resolved"): the word "Copy", turning "Copied" (rounds 3 and 13).
 */
export default function CopyWord({ value, label = 'Copy', what = '' }) {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!value) return null;
  const copy = async (e) => {
    e.stopPropagation();
    // React clears currentTarget after the synchronous part of the handler.
    const node = e.currentTarget.previousElementSibling;
    try {
      await navigator.clipboard.writeText(String(value));
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 1500);
    } catch {
      if (!node?.isConnected) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  };
  return (
    <button type="button" className={`ui-copy-word${done ? ' is-done' : ''}`} title={`${label}${what ? ` ${what}` : ''}`} onClick={copy} aria-label={done ? 'Copied' : `${label}${what ? ` ${what}` : ''}`}>
      {done ? <span className="ui-copy-word-done">Copied</span> : label}
    </button>
  );
}
