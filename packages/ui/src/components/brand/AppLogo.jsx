import React from 'react';
import ClorLogo from './ClorLogo.jsx';

const artwork = import.meta.glob('../../../../../docs/brand/apps/*.svg', {
  eager: true, import: 'default', query: '?url',
});
const productSlug = { accounting: 'books', admin: 'admin-centre' };

export default function AppLogo({ appId, name, height = 42, tone = 'dark', decorative = false }) {
  const slug = productSlug[appId] || appId;
  const version = tone === 'light' ? 'reverse' : 'primary';
  const src = artwork[`../../../../../docs/brand/apps/clor-${slug}-${version}.svg`];
  if (!src) return <ClorLogo size={height / 3} tone={tone} title={decorative ? '' : `CLOR ${name}`} />;
  return (
    <img className="clor-app-logo" src={src} alt={decorative ? '' : `CLOR ${name}`}
      style={{ height, width: 'auto', flexShrink: 0 }} />
  );
}
