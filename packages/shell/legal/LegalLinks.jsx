import React from 'react';
import { DOCUMENTS } from './legalDocuments';
import { legalHref } from './useLegalRoute';
import { operator } from '@platform/operator';

/**
 * The policy links, for a footer. Only documents that apply to CLOR exist —
 * there is no refund policy because CLOR takes no payments.
 */
export default function LegalLinks({ className = '', newTab = false }) {
  return (
    <nav aria-label="Legal" className={`legal-links ${className}`}>
      <ul>
        {Object.entries(DOCUMENTS).map(([key, d]) => (
          <li key={key}>
            <a href={legalHref(key)} target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener' : undefined}>{d.title}{newTab ? <span className="sr-only"> (opens in a new tab)</span> : null}</a>
          </li>
        ))}
        {operator.contactEmail ? (
          <li>
            <a href={`mailto:${operator.contactEmail}`}>Contact</a>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
