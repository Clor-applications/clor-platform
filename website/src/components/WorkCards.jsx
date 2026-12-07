import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Mark } from './Brand.jsx';

/*
 * A product's finished work as three small white cards that pop up one after
 * another, stay, and leave together. The Home hero swaps the product each
 * turn; a product page passes `loop` and the same three cards come round
 * again without a stop. Decorative: the same steps are listed on the page.
 */
export const TURN = 5200;
/* Where each of the three cards lands on the stage. */
const PLACES = [
  { x: 4, y: 6 },
  { x: 38, y: 38 },
  { x: 10, y: 70 },
];
export const CARD_ACCENT = { books: '#6d95ff', people: '#e58bf5', attendance: '#ffa64d', payroll: '#4cc3f0', projects: '#5cc8dc', timesheet: '#b9c1cf' };

export default function WorkCards({ product, name, steps, accent, loop = false }) {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!loop || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setTimeout(() => setTurn((now) => now + 1), TURN);
    return () => clearTimeout(timer);
  }, [loop, turn]);

  return (
    <div className="nx-work" aria-hidden="true" key={turn} style={{ '--nx-accent': accent }}>
      {steps.map(({ label, detail }, at) => (
        <div className="nx-done-card" key={label} style={{ left: PLACES[at % 3].x + '%', top: PLACES[at % 3].y + '%', '--at': at }}>
          <Mark product={product} size={40} />
          <div>
            <small>CLOR {name}</small>
            <b>{label}</b>
          </div>
          {detail ? <strong>{detail}</strong> : <span className="nx-done-tick"><Check size={16} strokeWidth={2.5} /></span>}
        </div>
      ))}
    </div>
  );
}
