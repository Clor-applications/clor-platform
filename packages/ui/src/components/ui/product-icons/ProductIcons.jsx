import { createContext, useContext } from 'react';
import specialistSheet from './books-specialist.svg?url';
import booksSheet from './books-navigation.webp?url';
import { iconCenters } from './booksIconPositions';

const ProductIcons = createContext(false);
const products = new Set(['admin', 'ops', 'people', 'attendance', 'payroll', 'accounting']);

export function hasProductIcons(appId) {
  return products.has(appId);
}

export function ProductIconProvider({ appId, children }) {
  return <ProductIcons.Provider value={hasProductIcons(appId)}>{children}</ProductIcons.Provider>;
}

export function useProductIcons() {
  return useContext(ProductIcons);
}

export function BooksGlyph({ name, size = 16, ...props }) {
  const point = iconCenters[name];
  if (!point) {
    return (
      <svg width={size} height={size} fill="currentColor" focusable="false" aria-hidden="true"
        data-icon-family="books" data-glyph={name} {...props}>
        <use href={specialistSheet + '#' + name} />
      </svg>
    );
  }
  const [x, y] = point;
  return (
    <svg width={size} height={size} viewBox={`${x - 64} ${y - 64} 128 128`}
      focusable="false" aria-hidden="true" data-icon-family="books" data-glyph={name} {...props}>
      <image width="1536" height="1024" href={booksSheet} />
    </svg>
  );
}
