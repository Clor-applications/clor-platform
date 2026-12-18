import React from 'react';

/**
 * Compact blocks keep the selected spinner treatment. Tables reserve their own row layout.
 */
export const loadsWithSpinner = () => typeof document === 'undefined' || document.documentElement.dataset.palette !== 'indigo';

/** The done state's clock: `flash()` after a save shows it for `ms`, then it goes. */
export const useDoneFlash = (ms = 1500) => {
  const [done, setDone] = React.useState(false);
  const timer = React.useRef(0);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const flash = React.useCallback(() => {
    clearTimeout(timer.current);
    setDone(true);
    timer.current = setTimeout(() => setDone(false), ms);
  }, [ms]);
  return [done, flash];
};

/**
 * "1 invoices" is the kind of thing that makes a product look unfinished.
 *
 * Covers the twenty-two nouns the lists actually use: plain +s ("invoices"),
 * -ies ("entries", "categories", "parties"), the -es that follows a sibilant
 * ("batches"), and the one irregular in the set — "salesmen", which has no
 * trailing s at all and would otherwise come through untouched.
 *
 * Anything this would get wrong takes `nounOne` instead of a longer rule.
 */
const IRREGULAR_SINGULARS = { salesmen: 'salesman', men: 'man', people: 'person', children: 'child' };

export const singularise = (noun) => {
  const s = String(noun || '');
  const hit = IRREGULAR_SINGULARS[s.toLowerCase()];
  if (hit) return hit;
  if (/ies$/i.test(s)) return `${s.slice(0, -3)}y`;
  if (/(ch|sh|s|x|z)es$/i.test(s)) return s.slice(0, -2);
  return s.replace(/s$/i, '');
};
