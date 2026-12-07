import React, { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from '../router.jsx';
import { Mark } from './Brand.jsx';
import { workStories } from './MotionGraphics.jsx';
import WorkCards, { TURN } from './WorkCards.jsx';

/*
 * The hero's stage: the current product's finished work pops up as three small
 * white cards, one after another, over the tower; they leave together and the
 * next product's cards pop up, without a stop. Under it, the four products on
 * one line; the current one's rule fills while it has its turn. The cards are
 * decorative (the same steps are listed on each product page); the product
 * line is the control.
 */
export default function HeroWork({ items, selected, onSelect }) {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setTimeout(() => onSelect?.((selected + 1) % items.length), TURN);
    return () => clearTimeout(timer);
  }, [selected, items.length, onSelect]);

  const current = items[selected];
  const steps = workStories[current.slug]?.steps || [];

  return (
    <>
      <WorkCards key={current.slug} product={current.product} name={current.name} steps={steps} accent={current.accent} />
      <div className="nx-turns">
        {items.map((item, at) => (
          <button type="button" key={item.slug} aria-pressed={at === selected} style={{ '--nx-accent': item.accent }} onClick={() => onSelect?.(at)}>
            <Mark product={item.product} size={28} />
            <b>{item.name}</b>
            <i key={at === selected ? 'on' : 'off'} />
          </button>
        ))}
        <Link href={'/products/' + current.slug} className="nx-turns-link">
          {current.line} <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </>
  );
}
