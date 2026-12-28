const pageHeaders = /* @clor-page-headers */ {};
const platformOrigin = 'https://app.clor.in';
const products = {
  'people.clor.in': ['People', 'Manage employee records, leave, approvals and HR workflows.', 'og-people'],
  'payroll.clor.in': ['Payroll', 'Run Indian payroll and manage statutory deductions, payslips and reporting.', 'og-payroll'],
  'attendance.clor.in': ['Attendance', 'Track attendance, shifts, timesheets and employee requests.', 'og-attendance'],
  'ops.clor.in': ['Ops', 'The CLOR workspace for support, customer operations and billing.', 'og'],
  'accounting.clor.in': ['Books', 'GST invoicing, accounting, inventory and business reports for Indian businesses.', 'og-books'],
};

export function preview(url) {
  if (url.origin === platformOrigin && /^\/ops(?:\/|$)/.test(url.pathname)) {
    return { fields: products['ops.clor.in'], canonical: platformOrigin + '/ops' };
  }
  if (!Object.hasOwn(products, url.hostname)) return null;
  return { fields: products[url.hostname], canonical: 'https://' + url.hostname + '/' };
}

export function previewTags({ fields, canonical }) {
  const [product, description, card] = fields;
  const title = 'CLOR ' + product;
  const image = 'https://clor.in/brand/' + card + '.png';
  const tags = {
    'meta[name="description"]': description,
    'meta[property="og:title"]': title,
    'meta[property="og:description"]': description,
    'meta[property="og:url"]': canonical,
    'meta[property="og:image"]': image,
    'meta[property="og:image:alt"]': title + ' preview',
    'meta[name="twitter:title"]': title,
    'meta[name="twitter:description"]': description,
    'meta[name="twitter:image"]': image,
    'meta[name="twitter:image:alt"]': title + ' preview',
  };
  return { title, tags };
}

export default {
  async fetch(request, env) {
    const asset = await env.ASSETS.fetch(request);
    if (!asset.headers.get('content-type')?.includes('text/html')) return asset;

    const metadata = request.method === 'GET' && asset.ok ? preview(new URL(request.url)) : null;
    const response = new Response(asset.body, asset);
    // Pages applies _headers to static responses. HTML returned by a Function
    // carries the same policy, copied at build time from that file.
    for (const [name, value] of Object.entries(pageHeaders)) response.headers.set(name, value);
    if (!metadata) return response;

    response.headers.delete('content-length');
    response.headers.delete('etag');
    const { title, tags } = previewTags(metadata);
    const html = new globalThis.HTMLRewriter()
      .on('title', { element: (element) => element.setInnerContent(title) })
      .on('link[rel="canonical"]', { element: (element) => element.setAttribute('href', metadata.canonical) });
    for (const [selector, content] of Object.entries(tags)) {
      html.on(selector, { element: (element) => element.setAttribute('content', content) });
    }
    return html.transform(response);
  },
};
