import React from 'react';

// An invoice, its posting and a confirmed balance, drawn for the blue sign-in panel.
const floatStyle = { transformBox: 'fill-box', transformOrigin: 'center' };

export default function AuthIllustration({ className = '' }) {
  return (
    <svg
      viewBox="4 22 406 256"
      fill="none"
      aria-hidden="true"
      className={className}
      role="presentation"
    >
      {/* Ledger baseline the invoice sits on. */}
      <line x1="24" y1="262" x2="396" y2="262" stroke="rgba(255,255,255,0.18)" strokeWidth="1.5" strokeDasharray="1 7" strokeLinecap="round" />

      {/* The invoice document. */}
      <g>
        <rect x="96" y="38" width="184" height="224" rx="14" fill="#fffaf1" stroke="#e9c89d" strokeWidth="1.5" />
        {/* header */}
        <rect x="118" y="62" width="76" height="9" rx="4.5" fill="#173d61" />
        <rect x="118" y="80" width="46" height="6" rx="3" fill="#96a9ba" />
        <circle cx="248" cy="72" r="13" fill="#ffd9a0" stroke="#e9a34f" strokeWidth="1.5" />
        <text x="248" y="77" textAnchor="middle" fontSize="13" fontWeight="700" fill="#693b16" fontFamily="Inter, sans-serif">₹</text>
        {/* line items */}
        {[108, 130, 152, 174].map((y) => (
          <g key={y}>
            <rect x="118" y={y} width="88" height="6" rx="3" fill="#abbac5" />
            <rect x="222" y={y} width="36" height="6" rx="3" fill="#5d788e" />
          </g>
        ))}
        <line x1="118" y1="196" x2="258" y2="196" stroke="#c9d1d5" strokeWidth="1" />
        {/* total row — the one line in brand colour */}
        <rect x="118" y="210" width="52" height="8" rx="4" fill="#86a8c3" />
        <rect x="204" y="206" width="54" height="16" rx="8" fill="#f39241" />
        <rect x="214" y="212" width="34" height="4" rx="2" fill="#663816" />
      </g>

      {/* Floating chip: debits = credits, balanced. */}
      <g className="ui-float" style={floatStyle}>
        <rect x="278" y="118" width="118" height="44" rx="12" fill="#e8f4fb" stroke="#a8cfe6" strokeWidth="1.5" />
        <circle cx="302" cy="140" r="11" fill="#19724f" stroke="#12573d" strokeWidth="1.5" />
        <path d="m297 140 3.5 3.5 7-7" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="322" y="130" width="58" height="6" rx="3" fill="#376a71" />
        <rect x="322" y="143" width="40" height="5" rx="2.5" fill="#8daeb0" />
      </g>

      {/* Floating chip: the trend, drawn ascending. */}
      <g className="ui-float-late" style={floatStyle}>
        <rect x="18" y="86" width="66" height="60" rx="12" fill="#e8f4fb" stroke="#a8cfe6" strokeWidth="1.5" />
        <rect x="32" y="122" width="8" height="14" rx="2" fill="#86a8c3" />
        <rect x="46" y="112" width="8" height="24" rx="2" fill="#44799b" />
        <rect x="60" y="102" width="8" height="34" rx="2" fill="#f39241" />
      </g>

      {/* Floating coin. */}
      <g className="ui-float" style={{ ...floatStyle, animationDelay: '0.9s' }}>
        <circle cx="336" cy="224" r="20" fill="#ffd9a0" stroke="#d78f41" strokeWidth="1.5" />
        <circle cx="336" cy="224" r="14" stroke="#d39a50" strokeWidth="1" />
        <text x="336" y="230" textAnchor="middle" fontSize="15" fontWeight="700" fill="#693b16" fontFamily="Inter, sans-serif">₹</text>
      </g>

      {/* Posting arc: document into ledger line. */}
      <path d="M280 236c26 10 44 18 56 26" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" strokeDasharray="2 6" strokeLinecap="round" />
    </svg>
  );
}
