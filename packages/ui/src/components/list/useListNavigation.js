import { useRef } from 'react';

/** Keep focus in the list when a pager or empty-state action disappears. */
export default function useListNavigation() {
  const searchRef = useRef(null);
  const resultsRef = useRef(null);
  const focusSearch = () => searchRef.current?.focus();
  const focusResults = () => {
    resultsRef.current?.focus({ preventScroll: true });
    resultsRef.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  };
  return { searchRef, resultsRef, focusSearch, focusResults };
}
