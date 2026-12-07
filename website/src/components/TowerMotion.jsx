import React, { useEffect, useRef } from 'react';
import { startMotes } from './tower-motes.js';

/* Motion over the Home hero's tower photograph: slow motes of light rising past the glass. Decorative. */
export default function TowerMotion() {
  const ref = useRef(null);
  useEffect(() => startMotes(ref.current), []);
  return <canvas className="nx-hero-motion" ref={ref} aria-hidden="true" />;
}
