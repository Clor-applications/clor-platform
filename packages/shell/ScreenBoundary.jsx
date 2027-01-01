import React from 'react';
import ErrorBoundary from '@ui/components/ui/ErrorBoundary';

// Keep navigation mounted and clear a failed screen when the user changes routes.
export default function ScreenBoundary({ resetKey, children, action }) {
  return <ErrorBoundary embedded resetKey={resetKey} action={action}>{children}</ErrorBoundary>;
}
