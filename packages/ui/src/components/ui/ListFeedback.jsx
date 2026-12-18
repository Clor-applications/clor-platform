import React from 'react';
import { FeedbackArt } from './FeedbackArt';

/** One live announcement for the whole list. Animate the group, never individual cells. */
export function ListSkeleton({ rows = 6, label = 'Loading…', avatar = false }) {
  return (
    <div className="ui-list-skeleton" data-avatar={avatar || undefined} role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} style={{ '--line-length': ['76%', '58%', '85%', '65%'][i % 4] }}>
            <span><i /><i /></span><i /><i /><i />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ListMessage({ error = false, empty = false, title, children, onAction, action = error ? 'Try again' : 'Clear filters' }) {
  return (
    <div className="ui-list-message" role={error ? 'alert' : 'status'}>
      <FeedbackArt kind={error ? 'error' : empty ? 'empty' : 'filtered'} />
      {title && <strong>{title}</strong>}
      {children && <p>{children}</p>}
      {onAction && <button className="ui-btn ui-btn-secondary" type="button" onClick={onAction}>{action}</button>}
    </div>
  );
}
