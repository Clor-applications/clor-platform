import React from 'react';
import horizontal from '../../../../../docs/brand/clor-logo.svg?url';
import stacked from '../../../../../docs/brand/clor-logo-stacked.svg?url';
import wordmark from '../../../../../docs/brand/clor-wordmark.svg?url';
import ClorMark, { BrandImage } from './ClorMark.jsx';

const HEIGHTS = { sm: 20, md: 28, lg: 40, xl: 56 };

/* Keep the visible lettering at the requested cap height in each lockup. */
const ARTWORK = {
  horizontal: { src: horizontal, width: 1410, height: 360 },
  stacked: { src: stacked, width: 995, height: 704 },
  wordmark: { src: wordmark, width: 962, height: 306 },
};
const CAP_HEIGHT = 250;

export default function ClorLogo({ variant = 'horizontal', size = 'md', color, className = '', title = 'CLOR' }) {
  const capHeight = typeof size === 'number' ? size : HEIGHTS[size] || HEIGHTS.md;
  if (variant === 'mark') return <ClorMark size={capHeight} color={color} className={className} title={title} />;

  const artwork = ARTWORK[variant] || ARTWORK.horizontal;
  return (
    <BrandImage
      src={artwork.src}
      width={Math.round((capHeight * artwork.width) / CAP_HEIGHT)}
      height={Math.round((capHeight * artwork.height) / CAP_HEIGHT)}
      color={color}
      className={className}
      title={title}
    />
  );
}
