import React from 'react';
import { SkeletonCard } from './Primitives';

export function AppLoading() {
  return (
    <div className="p-4" role="status" aria-label="Loading">
      <SkeletonCard lines={6} />
    </div>
  );
}
