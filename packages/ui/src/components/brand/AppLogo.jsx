import React from 'react';
import ClorLogo from './ClorLogo.jsx';

/** The app name and the approved CLOR artwork form one header lockup. */
export default function AppLogo({ name, size = 13, tone = 'dark' }) {
  // Offset from the full logo midpoint (735) to the lettering midpoint (961),
  // in the same 250-unit cap height as ClorLogo.
  const letteringOffset = ((961 - 735) / 250) * size;
  return (
    <span className="clor-app-logo" style={{ '--clor-lettering-offset': `${letteringOffset}px` }}>
      <ClorLogo size={size} tone={tone} title="" />
      <span className="clor-app-logo-name">{name}</span>
    </span>
  );
}
