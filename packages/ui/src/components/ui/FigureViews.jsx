import React, { useState } from 'react';

import './FigureViews.css';

/*
 * Three ways to show a few figures without four tiles (owner, 22 Nov 2026, styles E and H):
 * one big figure with a ledger of its parts (G), a ring cut into the day's parts (E), and one figure you switch between views of.
 */

const R = 48;
const C = 2 * Math.PI * R;

const formatCount = (value) => value.toLocaleString('en-IN');
const shareFormat = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });
const shareWords = (fraction) => fraction < 0.001 ? '<0.1%' : shareFormat.format(fraction);

/** Keep at most five slices. The remaining categories still count toward the total. */
export function topParts(parts, otherLabel = 'Other') {
  const ranked = parts.filter((part) => Number.isFinite(part.value) && part.value > 0).sort((a, b) => b.value - a.value);
  if (ranked.length <= 5) return ranked;
  const other = ranked.slice(4).reduce((sum, part) => sum + part.value, 0);
  return [...ranked.slice(0, 4), { key: 'remaining-categories', label: otherLabel, value: other, tone: 'none' }];
}

/** A donut and its legend share the same parts. Supply a formatter for money. */
export function PartsRing({ parts, total, middle, middleWords, label, formatValue = formatCount, showShares = false }) {
  const [lit, setLit] = useState(null);
  const shown = parts.filter((part) => Number.isFinite(part.value) && part.value > 0);
  const sum = Math.max(Number(total) || 0, shown.reduce((n, part) => n + part.value, 0));
  const arcs = shown.reduce((list, part) => {
    const last = list.at(-1);
    const offset = last ? last.offset - last.length : 0;
    return [...list, { ...part, length: (part.value / sum) * C, offset }];
  }, []);
  const active = shown.some((part) => part.key === lit) ? lit : null;
  const imageLabel = [label, shown.map((part) => `${formatValue(part.value)} ${part.label.toLowerCase()}`).join(', ')].filter(Boolean).join(': ');
  return (
    <div className="ui-ring" role="group" aria-label={label} data-show-shares={showShares || undefined} onPointerLeave={() => setLit(null)}>
      <div className="ui-ring-plot">
        <svg viewBox="0 0 120 120" className="ui-ring-svg" role="img" aria-label={imageLabel}>
          <circle cx="60" cy="60" r={R} className="ui-ring-track" />
          {arcs.map((arc, index) => (
            <circle
              key={arc.key}
              cx="60"
              cy="60"
              r={R}
              className="ui-ring-arc"
              data-part={index}
              data-tone={arc.tone}
              data-lit={active === arc.key || undefined}
              data-dim={(active && active !== arc.key) || undefined}
              strokeDasharray={`${arc.length - (arcs.length > 1 ? Math.min(1.5, arc.length * 0.18) : 0)} ${C}`}
              strokeDashoffset={arc.offset}
              onPointerEnter={() => setLit(arc.key)}
            />
          ))}
        </svg>
        <div className="ui-ring-middle">
          <b className="tabular-nums">{middle ?? formatValue(sum)}</b>
          {middleWords ? <span>{middleWords}</span> : null}
        </div>
      </div>
      <ul className="ui-ring-facts">
        {shown.map((part, index) => (
          <li key={part.key} data-part={index} data-tone={part.tone} data-lit={active === part.key || undefined} onPointerEnter={() => setLit(part.key)}>
            <span>{part.label}</span>
            <div className="ui-ring-value">
              <b className="tabular-nums">{formatValue(part.value)}</b>
              {showShares ? <span>{shareWords(part.value / sum)}</span> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A proportion bar with the value of every visible segment available as text. */
export function PartsBar({ parts, middle, middleWords, label }) {
  const shown = parts.filter((part) => part.value > 0);
  return (
    <figure className="ui-parts-bar" aria-label={label}>
      <figcaption className="ui-parts-bar-caption">
        <strong className="tabular-nums">{middle}</strong>
        <span>{middleWords}</span>
      </figcaption>
      <div className="ui-parts-bar-track" aria-hidden="true">
        {shown.map((part) => <span key={part.key} data-tone={part.tone} style={{ flexGrow: part.value }} />)}
      </div>
      <ul className="ui-parts-bar-key">
        {shown.map((part) => (
          <li key={part.key}>
            <span className="ui-parts-bar-dot" data-tone={part.tone} aria-hidden="true" />
            <span>{part.label}</span>
            <strong className="tabular-nums">{part.value}</strong>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/**
 * One figure, four views (style H): a switch picks what to look at, the big figure
 * is the newest value, and the columns are its history with the newest drawn strong.
 * Each view: { key, label, value (the big figure in words), points: [{ key, label, value, words }] }.
 */
export function ViewSwitch({ views, label, initial }) {
  const [on, setOn] = useState(initial || views[0]?.key);
  const view = views.find((v) => v.key === on) || views[0];
  if (!view) return null;
  const max = Math.max(1, ...view.points.map((p) => Math.abs(Number(p.value) || 0)));
  return (
    <div className="ui-views">
      <div className="ui-views-switch" role="group" aria-label={label}>
        {views.map((v) => (
          <button key={v.key} type="button" aria-pressed={v.key === view.key} onClick={() => setOn(v.key)}>
            <span>{v.label}</span>
            <b className="tabular-nums">{v.short ?? v.value}</b>
          </button>
        ))}
      </div>
      <div className="ui-views-body">
        <div className="ui-views-figure">
          <b className="tabular-nums">{view.value}</b>
          {view.note ? <span>{view.note}</span> : null}
        </div>
        {view.points.length ? (
          <ol className="ui-views-cols" aria-label={view.colsLabel || `${view.label}, month by month`}>
            {view.points.map((p, i) => (
              <li key={p.key} aria-label={`${p.label}: ${p.words}`} title={`${p.label}: ${p.words}`} data-now={i === view.points.length - 1 || undefined}>
                <span className="ui-views-col" aria-hidden="true"><i style={{ height: `${Math.max(2, (Math.abs(Number(p.value) || 0) / max) * 100)}%` }} /></span>
                <span className="ui-views-month" aria-hidden="true">{p.tick ?? p.label}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </div>
  );
}

/** A ledger row: a button when it opens something, plain otherwise. */
const Row = ({ onClick, ...rest }) => (onClick ? <button type="button" onClick={onClick} {...rest} /> : <div {...rest} />);

/**
 * The figures as one big number and a ledger (owner, 22 Nov 2026, style G, replacing
 * the four tiles): the hero says the one thing, and each row under it is a share of
 * the hero's whole, drawn as a bar, with its number at the end. Every row opens the
 * screen that owns it. A row at nought is left out, as DESIGN.md asks of figures.
 */
export function FigureLedger({ hero, rows, label, children = null }) {
  const shown = rows.filter((r) => r.always || r.value == null || Number(r.value) > 0);
  return (
    <section className="ui-figledger" aria-label={label}>
      <div className="ui-figledger-hero">
        {hero.label ? <p className="ui-figledger-kicker">{hero.label}</p> : null}
        <p className="ui-figledger-figure tabular-nums">{hero.value}</p>
        <p className="ui-figledger-words">{hero.words}</p>
        {hero.pill ? <span className="ui-figledger-pill" data-tone={hero.tone || undefined}>{hero.pill}</span> : null}
        {children}
      </div>
      <ul className="ui-figledger-rows">
        {shown.map((r) => (
          <li key={r.key}>
            <Row className="ui-figledger-row" onClick={r.onClick} data-tone={r.tone || undefined}>
              <span className="ui-figledger-label">
                <b>{r.label}</b>
                {r.sub ? <span>{r.sub}</span> : null}
              </span>
              <span className="ui-figledger-bar" aria-hidden="true">
                {r.share != null ? <i style={{ width: `${Math.max(r.value ? 2 : 0, Math.min(100, r.share * 100))}%` }} /> : null}
              </span>
              <span className="ui-figledger-n tabular-nums">{r.value == null ? '–' : r.value}</span>
            </Row>
          </li>
        ))}
      </ul>
    </section>
  );
}
