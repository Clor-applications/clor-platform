import { createElement, useEffect, useState } from 'react';

import { ProductIconProvider } from '@ui/components/ui/product-icons/ProductIcons';
import { APPS } from './registry';
import AuthLayout from './AuthLayout';

/**
 * A page an app offers to people who are not CLOR users — Attendance's
 * employee portal at #/portal — named by the address, like the legal pages.
 * Apps declare them in their manifest (`publicPages`); the shell only routes.
 */
const PAGES = Object.fromEntries(APPS.flatMap((app) =>
  Object.entries(app.publicPages || {}).map(([page, Screen]) => [page, { appId: app.id, Screen }])));

const pageFrom = (hash) => {
  const m = /^#\/([a-z-]+)(?:[/?]|$)/.exec(String(hash || ''));
  return m && PAGES[m[1]] ? m[1] : null;
};

/** The public page the address names, if any. */
export function usePublicPage() {
  const [page, setPage] = useState(() => (typeof window === 'undefined' ? null : pageFrom(window.location.hash)));
  useEffect(() => {
    const onHash = () => setPage(pageFrom(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return page;
}

export function renderPublicPage(page) {
  const { appId, Screen } = PAGES[page];
  return createElement(ProductIconProvider, { appId }, createElement(Screen, { AuthLayout }));
}
