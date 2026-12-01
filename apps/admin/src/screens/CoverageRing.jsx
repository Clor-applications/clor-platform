import React from 'react';

export default function CoverageRing({ percent }) {
  return (
    <svg className="wsh-coverage" role="img" viewBox="0 0 50 50" aria-label={`${percent}% of active members have an authenticator`}>
      <circle cx="25" cy="25" r="21" fill="none" stroke="rgb(var(--border))" strokeWidth="5" />
      <circle cx="25" cy="25" r="21" fill="none" stroke="rgb(var(--pos))" strokeWidth="5" pathLength="100" strokeDasharray={`${percent} 100`} transform="rotate(-90 25 25)" />
      <text x="25" y="25" dy=".35em" textAnchor="middle">{percent}%</text>
    </svg>
  );
}
