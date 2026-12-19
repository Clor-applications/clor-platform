import { useEffect, useRef, useState } from 'react';

/** Online and offline as the browser tells it, with the time the screen last had fresh figures. */
export function useConnection(onBack) {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [since, setSince] = useState(() => new Date());
  const [back, setBack] = useState(false);
  const backRef = useRef(onBack);
  useEffect(() => { backRef.current = onBack; });
  useEffect(() => {
    let hide;
    const off = () => setOnline(false);
    const on = () => {
      setOnline(true);
      setSince(new Date());
      setBack(true);
      backRef.current?.();
      clearTimeout(hide);
      hide = setTimeout(() => setBack(false), 3000);
    };
    window.addEventListener('offline', off);
    window.addEventListener('online', on);
    return () => { window.removeEventListener('offline', off); window.removeEventListener('online', on); clearTimeout(hide); };
  }, []);
  return { online, since, back, markFresh: () => setSince(new Date()) };
}
