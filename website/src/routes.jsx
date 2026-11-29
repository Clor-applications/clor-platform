import React from 'react';
import { PRODUCTS, SITE } from './site.js';
import { PRODUCT_CONTENT } from './content.js';
import Home from './pages/Home.jsx';
import Landing from './pages/Landing.jsx';
import Demo from './pages/Demo.jsx';
import Product, { Products } from './pages/Product.jsx';
import { About, Businesses, Contact, Firms, Integrations, Legal, NotFound, Resources, Security, ServiceStatus, Team } from './pages/Pages.jsx';
import Pricing from './pages/Pricing.jsx';
import switzerUrl from './fonts/switzer-variable.woff2?url';
import geistUrl from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url';

/** Every page: its address, title, description and component. The sitemap is made from this list. */
export const ROUTES = [
  { path: '/', title: 'CLOR: accounting, HR and payroll for Indian companies', description: 'GST invoicing and accounts, employee records, attendance from biometric readers, and payroll with PF, ESI and TDS, for Indian companies. Use one CLOR product or several.', ownNav: true, page: () => <Landing /> },
  { path: '/products', title: 'Products', description: 'CLOR Books, Payroll, People and Attendance, with Projects and Timesheet on the way. Buy only the ones you need.', page: () => <Products /> },
  ...PRODUCTS.map((p) => ({
    path: `/products/${p.slug}`,
    title: `CLOR ${p.name}${p.status === 'soon' ? ' (coming soon)' : ''}`,
    description: p.status === 'soon' ? PRODUCT_CONTENT[p.slug].intro : `${p.line} ${PRODUCT_CONTENT[p.slug].intro}`.slice(0, 300),
    product: p.slug,
    page: () => <Product slug={p.slug} />,
  })),
  { path: '/solutions/businesses', title: 'CLOR for businesses', description: 'GST invoices, staff records, attendance and salaries for Indian companies, under one sign-in.', page: () => <Businesses /> },
  { path: '/solutions/accounting-firms', title: 'CLOR for accounting firms', description: 'Work in your clients’ CLOR books with your own sign-in and the access they give you.', page: () => <Firms /> },
  { path: '/pricing', title: 'Pricing', description: 'Plans and prices for CLOR Books, Payroll, People and Attendance. Each product has its own subscription: pay for the products you use.', page: () => <Pricing /> },
  { path: '/integrations', title: 'Integrations', description: 'Biometric readers, Tally, HR tools, single sign-on, SCIM, the API, UPI and GST e-invoicing.', page: () => <Integrations /> },
  { path: '/resources', title: 'Guides', description: 'How to set up readers, the on-site connector, Tally, HR tools, single sign-on and directory sync.', page: () => <Resources /> },
  { path: '/company/about', title: 'About', description: `${SITE.company} makes CLOR in Bengaluru: accounting, HR, payroll and attendance on one set of records.`, page: () => <About /> },
  { path: '/company/team', title: 'Team', description: 'The founders and directors of CLOR: Anand S R, CA Nalina Kumari, Suresh Kumar and Punar Gowda.', page: () => <Team /> },
  { path: '/demo', title: 'Request a demo', description: 'Tell us about your company and the CLOR products you want to see. We call within one working day to set up a demo.', page: () => <Demo /> },
  { path: '/contact', title: 'Contact', description: 'Write to the CLOR team about your business, pricing or CLOR for accounting firms.', page: () => <Contact /> },
  { path: '/status', title: 'Status', description: 'Whether CLOR is working right now: sign-in, Books, People, Attendance and Payroll.', page: () => <ServiceStatus /> },
  { path: '/security', title: 'Security', description: 'How CLOR keeps each company’s data apart and safe: Mumbai hosting, sign-in, second approvals, audit trail and export.', page: () => <Security /> },
  { path: '/legal/privacy', title: 'Privacy notice', description: 'What CLOR collects, why, who else sees it, how long it is kept, and your rights.', page: () => <Legal doc="privacy" /> },
  { path: '/legal/terms', title: 'Terms of service', description: 'The agreement between your company and CLOR Applications Private Limited for using CLOR: accounts, fees, your data, and how either side can end it.', page: () => <Legal doc="terms" /> },
  { path: '/legal/refund', title: 'Refund and cancellation', description: 'How CLOR subscriptions are billed, how to cancel a product or a company, and when a payment is refunded.', page: () => <Legal doc="refund" /> },
  { path: '/legal/dpa', title: 'Data processing agreement', description: 'How CLOR handles the personal data your company keeps in it, as your processor: security, where it is kept, who else processes it, and deletion.', page: () => <Legal doc="dpa" /> },
  { path: '/legal/delivery', title: 'Delivery policy', description: 'How you receive CLOR after you sign up or pay: by email, with nothing shipped.', page: () => <Legal doc="delivery" /> },
  { path: '/legal/cookies', title: 'Cookies and browser storage', description: 'The cookies and browser storage CLOR uses to keep you signed in and remember your choices, and how to clear them.', page: () => <Legal doc="cookies" /> },
];

/* The home page as it was before 29 Nov 2026, kept out of the sitemap for comparison until the owner retires it. */
export const CLASSIC = { path: '/classic', title: 'CLOR home, earlier version', description: 'The earlier home page.', page: () => <Home />, noindex: true };

export const NOT_FOUND = { path: '/404', title: 'Page not found', description: 'This page isn’t here.', page: () => <NotFound />, noindex: true };

export const routeFor = (path) => (path === CLASSIC.path ? CLASSIC : ROUTES.find((r) => r.path === path) || NOT_FOUND);

export const usesEditorialNav = (route) => !route.ownNav && route !== CLASSIC && route.product !== 'books';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The <head> for a page: title, description, canonical and sharing tags. */
/** The tab title: the home page's own, every other page's followed by the brand. */
export const titleFor = (r) => (r.path === '/' || r.title.startsWith('CLOR') ? r.title : `${r.title} | CLOR`);

export function headFor(path) {
  const r = routeFor(path);
  const title = titleFor(r);
  const fontUrl = r.ownNav || usesEditorialNav(r) ? geistUrl : switzerUrl;
  const url = `${SITE.url}${r.path === '/' ? '/' : r.path}`;
  const api = new URL(SITE.apiUrl, SITE.url).origin;
  return [
    `<link rel="preload" href="${fontUrl}" as="font" type="font/woff2" crossorigin />`,
    ...(api === new URL(SITE.url).origin ? [] : [`<link rel="preconnect" href="${api}" crossorigin />`]),
    ...(r.path === '/pricing' ? ['<script src="/period.js"></script>'] : []),
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(r.description)}" />`,
    r.noindex ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="CLOR" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(r.description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${SITE.url}/brand/${r.product ? `og-${r.product}` : 'og'}.png?v=b2" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    ...structuredData(r, url).map((d) => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`),
  ].join('\n    ');
}

/*
 * What search engines read about the company and each product (schema.org,
 * platform audit 11 Nov 2026). Facts only from SITE and PRODUCTS; no prices or
 * ratings, which go out of date or would be made up.
 */
const ORG = {
  '@type': 'Organization',
  '@id': `${SITE.url}/#org`,
  name: SITE.name,
  legalName: SITE.company,
  url: `${SITE.url}/`,
  logo: `${SITE.url}/brand/clor-mark-512-b2.png`,
  email: SITE.contactEmail,
  address: { '@type': 'PostalAddress', streetAddress: SITE.address, addressLocality: 'Bengaluru', addressRegion: 'Karnataka', postalCode: '560064', addressCountry: 'IN' },
};
function structuredData(r, url) {
  if (r.noindex) return [];
  if (r.path === '/') {
    return [{ '@context': 'https://schema.org', '@graph': [ORG, { '@type': 'WebSite', '@id': `${SITE.url}/#site`, name: SITE.name, url: `${SITE.url}/`, publisher: { '@id': ORG['@id'] }, inLanguage: 'en-IN' }] }];
  }
  const p = r.product && PRODUCTS.find((x) => x.slug === r.product);
  if (p && p.status !== 'soon') {
    return [{
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: `CLOR ${p.name}`,
      description: r.description,
      url,
      image: `${SITE.url}/brand/og-${p.slug}.png?v=b2`,
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: p.category,
      operatingSystem: 'Web',
      publisher: ORG,
    }];
  }
  return [];
}
