import React from 'react';
import horizontal from '../../../../../docs/brand/clor-logo.svg?url';
import horizontalLight from '../../../../../docs/brand/clor-logo-light.svg?url';
import stacked from '../../../../../docs/brand/clor-logo-stacked.svg?url';
import stackedLight from '../../../../../docs/brand/clor-logo-stacked-light.svg?url';
import wordmark from '../../../../../docs/brand/clor-wordmark.svg?url';
import wordmarkLight from '../../../../../docs/brand/clor-wordmark-light.svg?url';
import markLight from '../../../../../docs/brand/clor-mark-light.svg?url';
import ClorMark, { BrandImage } from './ClorMark.jsx';

const HEIGHTS = { sm: 20, md: 28, lg: 40, xl: 56 };

/* Keep the visible lettering at the requested cap height in each lockup. The light (reverse) artwork is the
   owner's own file for dark grounds, same size as the standard one. */
const ARTWORK = {
  horizontal: { src: horizontal, light: horizontalLight, width: 1410, height: 360 },
  stacked: { src: stacked, light: stackedLight, width: 995, height: 704 },
  wordmark: { src: wordmark, light: wordmarkLight, width: 962, height: 306 },
};
const CAP_HEIGHT = 250;

export default function ClorLogo({ variant = 'horizontal', size = 'md', color, tone = 'dark', className = '', title = 'CLOR' }) {
  const capHeight = typeof size === 'number' ? size : HEIGHTS[size] || HEIGHTS.md;
  const light = tone === 'light' && !color;
  if (variant === 'mark') {
    if (light) return <BrandImage src={markLight} width={capHeight} height={capHeight} className={className} title={title} />;
    return <ClorMark size={capHeight} color={color} className={className} title={title} />;
  }

  const artwork = ARTWORK[variant] || ARTWORK.horizontal;
  return (
    <BrandImage
      src={light ? artwork.light : artwork.src}
      width={Math.round((capHeight * artwork.width) / CAP_HEIGHT)}
      height={Math.round((capHeight * artwork.height) / CAP_HEIGHT)}
      color={color}
      className={className}
      title={title}
    />
  );
}
