import React from 'react';
import mark from '../../../../../docs/brand/clor-mark.svg?url';

const artworkStyle = { display: 'inline-block', verticalAlign: 'middle', flexShrink: 0 };

export function BrandImage({ src, width, height, color, className, title }) {
  if (color) {
    return (
      <span
        role={title ? 'img' : undefined}
        aria-label={title || undefined}
        aria-hidden={title ? undefined : true}
        className={className}
        style={{ ...artworkStyle, width, height, backgroundColor: color, mask: `url("${src}") center / contain no-repeat` }}
      />
    );
  }
  return <img src={src} width={width} height={height} alt={title} className={className} style={artworkStyle} />;
}

export default function ClorMark({ size = 28, color, className = '', title = 'CLOR' }) {
  return <BrandImage src={mark} width={size} height={size} color={color} className={className} title={title} />;
}
