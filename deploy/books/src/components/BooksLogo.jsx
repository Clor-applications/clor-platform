import React from 'react';
import primary from '../../../../docs/brand/apps/clor-books-primary.svg?url';
import reverse from '../../../../docs/brand/apps/clor-books-reverse.svg?url';

export default function BooksLogo({ className = '', onDark = false, decorative = false }) {
  return <img src={onDark ? reverse : primary} alt={decorative ? '' : 'CLOR Books'}
    className={`${onDark ? '' : 'clor-books-logo'} ${className}`} />;
}
