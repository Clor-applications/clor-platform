import { createElement } from 'react';

import { ProductGlyph, useProductIcons } from './product-icons/ProductIcons';
import { destinations } from './product-icons/destinations';
import { FLUENT_EMOJI } from './fluentEmoji.data';

/** Shared navigation component. Both families are bundled locally. */
export function emoji(name) {
  const body = FLUENT_EMOJI[name];
  if (!body) throw new Error(`Fluent Emoji "${name}" is not in fluentEmoji.data.js; run node scripts/build-emoji-icons.mjs`);
  function Emoji({ size = 16, className, style, strokeWidth: _s, absoluteStrokeWidth: _a, color: _c, ...rest }) {
    if (useProductIcons()) {
      return <ProductGlyph {...rest} family="fluent" name={destinations[name]} size={size} className={className} style={style} />;
    }
    return createElement('svg', {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: '0 0 32 32',
      width: size,
      height: size,
      focusable: 'false',
      className: className ? `ui-emoji ${className}` : 'ui-emoji',
      style,
      'data-emoji': name,
      ...rest,
      dangerouslySetInnerHTML: { __html: body },
    });
  }
  Emoji.displayName = `Emoji(${name})`;
  return Emoji;
}
