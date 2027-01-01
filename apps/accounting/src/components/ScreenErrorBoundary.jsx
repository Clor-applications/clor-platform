import React from 'react';
import ErrorBoundary from '@ui/components/ui/ErrorBoundary';

export const ThrowError = ({ error }) => {
  throw error;
};

// The Books menu stays available even if the open document cannot render.
export default function ScreenErrorBoundary({ resetKey, children }) {
  return <ErrorBoundary embedded resetKey={resetKey}>{children}</ErrorBoundary>;
}
