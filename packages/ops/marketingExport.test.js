import { expect, it } from 'vitest';
import { marketingExport } from './marketingExport';

const tag = 'clor-team-books-2027-01-18';
function asset(source, body) {
  const text = body + '\n\nhttps://clor.in/demo?utm_source=' + source + '&utm_medium=organic&utm_campaign=' + tag;
  return { text, copy: text, state: 'approved', source };
}

it('exports only approved material with a matching CLOR destination', () => {
  const post = asset('linkedin', 'Check your ledger');
  expect(marketingExport(post, tag).contents).toBe(post.copy);
  expect(marketingExport({ ...post, state: 'draft' }, tag)).toBeNull();
  expect(marketingExport({ ...post, source: 'email' }, tag)).toBeNull();
  expect(marketingExport({ ...post, copy: post.copy + '?q' }, tag)).toBeNull();
  expect(marketingExport(post, tag + '-other')).toBeNull();
});

it('keeps markup inert and email drafts unaddressed', () => {
  const page = marketingExport(asset('blog', '<script>test</script>\n\n<a href="bad">'), tag);
  expect(page.contents).not.toContain('<script>');
  expect(page.contents).toContain('&lt;script&gt;');
  expect(page.contents).toContain('content="noindex"');
  const mail = marketingExport(asset('email', 'Subject: Example\r\nBcc: test\n\nPrivate sample'), tag);
  expect(mail.name).toMatch(/\.eml$/);
  expect(mail.contents).toContain('X-Unsent: 1');
  expect(mail.contents).not.toMatch(/^(?:To|Bcc|Cc):/mi);
});
