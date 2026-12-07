export function repositoryHref(path = '', revision = 'main', line) {
  const query = new URLSearchParams({ view: 'repository' });
  if (path) query.set('path', path);
  if (revision === 'guide') query.set('revision', 'guide');
  if (line) query.set('line', String(line));
  return `/explore?${query}`;
}

export function readRelativePath(path, href) {
  if (!href || href.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return null;
  const [target] = href.split(/[?#]/, 1);
  const parts = target.startsWith('/') ? [] : path.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    let decoded;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!decoded || decoded === '.') continue;
    if (decoded === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (decoded.includes('/')) {
      return null;
    } else {
      parts.push(decoded);
    }
  }
  return parts.join('/');
}

export function describePath(path) {
  if (path.startsWith('server/prisma')) return 'Database models, fields, and changes to how CLOR stores information.';
  if (path.startsWith('server/src/routes')) return 'Requests the CLOR server accepts from screens and integrations.';
  if (path.startsWith('server/src/services')) return 'Business rules the server uses to process information.';
  if (path === 'apps' || path.startsWith('apps/')) return 'Customer-facing screens, shared features, and app-specific controls.';
  if (path.startsWith('packages/')) return 'Components and platform services used by more than one area of CLOR.';
  if (path.startsWith('console/')) return 'The Engineering Console, including its screens and server.';
  if (path.startsWith('website/public/brand') || path.startsWith('console/web/public')) return 'Logos, icons, and illustrations used on CLOR screens.';
  if (path.startsWith('deploy/')) return 'Where CLOR runs and how it is published.';
  if (path === 'docs' || path.startsWith('docs/') || path.endsWith('.md')) return 'Guides, design decisions, and operating notes for CLOR.';
  if (path.startsWith('.github/workflows')) return 'Automated checks and publishing workflows.';
  if (path.includes('/test') || path.startsWith('e2e/') || /\.(test|spec)\./.test(path)) return 'Tests that check how CLOR behaves.';
  return '';
}

function summaries(data) {
  return [
    ...data.products.flatMap(({ layers }) => layers),
    ...data.leave,
    ...data.endpoints.map(({ name, result, source }) => ({ name, detail: result, source })),
    ...data.stores,
    ...data.assets,
  ];
}

export function sourceNotes(data, path) {
  const matches = summaries(data).filter(({ source }) => source.path === path);
  const unique = new Map();
  for (const entry of matches) {
    const name = entry.name ?? entry.title;
    if (!unique.has(name)) unique.set(name, entry);
  }
  return [...unique.values()];
}

function indexedModule(path, specifier, paths) {
  const relative = specifier.startsWith('@ui/') ? `packages/ui/src/${specifier.slice(4)}` : readRelativePath(path, specifier);
  if (!relative) return null;
  const base = relative.replace(/\.js$/, '');
  return [relative, ...['.js', '.jsx', '.ts', '.tsx', '/index.js', '/index.ts'].map((suffix) => base + suffix)].find((candidate) => paths.has(candidate));
}

export function sourceOutline(path, content, paths) {
  const sections = [];
  const models = [];
  const screens = [];
  const screenIndex = /(?:^|\/)screens\.[jt]sx?$/.test(path);
  const dependencies = new Set();
  const lines = content.split('\n');
  let model = null;

  for (const [i, line] of lines.entries()) {
    const number = i + 1;
    if (path.endsWith('.prisma')) {
      const name = /^\s*model\s+(\w+)\s*\{/.exec(line)?.[1];
      if (name) {
        model = { name, line: number, fields: [] };
        models.push(model);
      } else if (/^\s*\}/.test(line)) {
        model = null;
      } else if (model) {
        const field = /^\s*(\w+)\s+(\S+)/.exec(line);
        if (field) model.fields.push({ name: field[1], type: field[2] });
      }
    } else {
      const route = /\.(get|post|put|delete|patch)\(\s*(['"`])([^'"`]+)\2/.exec(line);
      const declaration = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|interface|type|enum)\s+(\w+)/.exec(line);
      if (route && route[3].includes('/')) sections.push({ name: route[3], line: number, method: route[1].toUpperCase() });
      else if (declaration) sections.push({ name: declaration[1], line: number });
      const table = /^\s*CREATE TABLE(?: IF NOT EXISTS)?\s+"?(\w+)"?/i.exec(line);
      if (table) sections.push({ name: table[1], line: number });

      const imported = /(?:^import\s+(?:.+?\s+from\s+)?|\bfrom\s+)(['"])((?:\.|@ui\/)[^'"]+)\1/.exec(line);
      const related = imported && indexedModule(path, imported[2], paths);
      if (related && related !== path) {
        const exported = screenIndex && /^export\s*\{([^}]+)\}/.exec(line)?.[1];
        if (exported) {
          for (const name of exported.split(',')) {
            const label = name.trim().split(/\s+as\s+/).at(-1);
            if (label) screens.push({ label: label.replace(/([a-z0-9])([A-Z])/g, '$1 $2'), path: related });
          }
        } else if (dependencies.size < 12) {
          dependencies.add(related);
        }
      }
    }
  }
  return { sections, models, screens, dependencies: [...dependencies], lines };
}
