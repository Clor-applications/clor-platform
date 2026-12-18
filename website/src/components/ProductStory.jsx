import React, { useEffect, useState } from 'react';
import { Check, ShieldCheck } from 'lucide-react';
import ScreenPiece, { PIECES } from './ScreenPieces.jsx';

/*
 * The sections of a product page below its hero. Each one pairs the page's
 * words with a piece of the product's screen, built in code and moving all
 * the time: fixes run down the page in a zig-zag, features are tiles, the
 * workflow is a line that fills, access is a list beside who-sees-what.
 */

/* An index that walks 0..count-1 for ever. Still under reduced motion. */
function useTurn(count, beat) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (count < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setTimeout(() => setAt((now) => (now + 1) % count), beat);
    return () => clearTimeout(timer);
  }, [at, count, beat]);
  return [at, setAt];
}

/** Before and after, one row per problem: the words on one side, the screen that fixes it on the other. */
export function FixStory({ problems, name, slug }) {
  const pieces = PIECES[slug]?.fixes || [];
  return (
    <ul className="nx-zig">
      {problems.map(([problem, fix], index) => (
        <li key={problem}>
          <div className="nx-zig-copy">
            <s>{problem}</s>
            <p>{fix}</p>
            <span className="nx-zig-tag"><Check size={15} strokeWidth={3} aria-hidden="true" /> With CLOR {name}</span>
          </div>
          <div className="nx-shot">{pieces[index] ? <ScreenPiece spec={pieces[index]} /> : null}</div>
        </li>
      ))}
    </ul>
  );
}

/** The features as tiles, each with its own piece of screen; a light visits them in turn. */
export function FeatureTour({ features, slug }) {
  const pieces = PIECES[slug]?.features || [];
  const [at, setAt] = useTurn(features.length, 2600);
  return (
    <dl className="nx-tiles">
      {features.map(([feature, detail], index) => (
        <div key={feature} data-on={index === at} onPointerEnter={() => setAt(index)}>
          <dt>{feature}</dt>
          <dd>
            {detail}
            {pieces[index] && <div className="nx-tile-piece"><ScreenPiece spec={pieces[index]} small /></div>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The month's work: the steps stand in a row; each is reached in turn, then it starts again. */
export function FlowLine({ steps }) {
  const [at] = useTurn(steps.length + 1, 1900);
  const reached = Math.min(at, steps.length - 1);
  return (
    <div className="nx-path-stage">
      <ol className="nx-path" style={{ '--steps': steps.length, '--done': steps.length > 1 ? reached / (steps.length - 1) : 1 }}>
        {steps.map(([step, detail], index) => (
          <li key={step} data-on={index <= at} data-now={index === reached}>
            <span className="nx-path-node" aria-hidden="true">{index < at ? <Check size={18} strokeWidth={2.5} /> : index + 1}</span>
            <h3>{step}</h3>
            <p>{detail}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The access rules, one per line and checked in turn, beside the people they apply to. */
export function AccessRules({ text, slug, children }) {
  const rules = text
    .split(/;\s+|\.\s+/)
    .map((rule) => rule.replace(/\.$/, '').trim())
    .filter(Boolean)
    .map((rule) => rule[0].toUpperCase() + rule.slice(1) + '.');
  const [at] = useTurn(rules.length, 2800);
  const rows = PIECES[slug]?.access;
  return (
    <div className="nx-access">
      <div>
        <ul>
          {rules.map((rule, index) => (
            <li key={rule} data-on={index === at}>
              <ShieldCheck size={22} strokeWidth={1.75} aria-hidden="true" />
              <span>{rule}</span>
            </li>
          ))}
        </ul>
        {children}
      </div>
      {rows ? <div className="nx-shot"><ScreenPiece spec={{ kind: 'roles', title: 'Who sees what', rows }} /></div> : null}
    </div>
  );
}
