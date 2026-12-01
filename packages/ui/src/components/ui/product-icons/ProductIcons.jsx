import { createContext, useContext } from 'react';
import fluentSprite from './fluent-color.svg?url';
import heroSprite from './hero-actions.svg?url';

const ProductIcons = createContext(false);
const products = new Set(['admin', 'ops', 'people', 'attendance', 'payroll']);

export function hasProductIcons(appId) {
  return products.has(appId);
}

export function ProductIconProvider({ appId, children }) {
  return <ProductIcons.Provider value={hasProductIcons(appId)}>{children}</ProductIcons.Provider>;
}

export function useProductIcons() {
  return useContext(ProductIcons);
}

// External symbols keep gradients out of the page's ID namespace, including in dialogs.
export function ProductGlyph({ family, name, size = 16, strokeWidth: _stroke, absoluteStrokeWidth: _absolute, ...props }) {
  const sheet = family === 'fluent' ? fluentSprite : heroSprite;
  return (
    <svg width={size} height={size} focusable="false" aria-hidden="true" data-icon-family={family} data-glyph={name} {...props}>
      <use href={sheet + '#' + name} />
    </svg>
  );
}

export function actionIcon(Original, name) {
  function ActionIcon(props) {
    return useProductIcons()
      ? <ProductGlyph {...props} family="hero" name={name} />
      : <Original {...props} />;
  }
  ActionIcon.displayName = Original.displayName;
  return ActionIcon;
}
