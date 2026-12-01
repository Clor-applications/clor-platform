import React from 'react';
import ClorLogo from './ClorLogo.jsx';

/** The app name and the approved CLOR artwork form one header lockup. */
export default function AppLogo({ name, size = 13 }) {
  return (
    <span className="clor-app-logo">
      <ClorLogo size={size} title="" />
      <span className="clor-app-logo-name">{name}</span>
    </span>
  );
}
