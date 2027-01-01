// Local drafts only. The approved body is never treated as markup, a URL,
// recipient or transport header. Keep the demo destination server-issued.
const escapeHtml = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const utf8 = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
export function marketingExport(item, tag) {
  if (!['approved', 'shared'].includes(item.state) || !/^clor-team-[a-z]+-\d{4}-\d{2}-\d{2}$/.test(tag)) return null;
  const link = item.text.split('\n').at(-1);
  if (!/^https:\/\/clor\.in\/demo\?utm_source=[a-z]+&utm_medium=[a-z]+&utm_campaign=clor-team-[a-z0-9-]+$/.test(link) ||
      !link.endsWith('=' + tag) || !link.includes('utm_source=' + item.source + '&') || !item.copy.endsWith('\n' + link)) return null;
  const body = item.copy.slice(0, -link.length).trim();
  const [first, ...rest] = body.split('\n');
  const file = (ext, mime, contents) => ({ name: tag + '-' + item.source + '.' + ext, mime, contents });
  if (['landing', 'blog'].includes(item.source)) {
    const title = escapeHtml(first);
    const paragraphs = rest.join('\n').trim().split(/\n{2,}/).filter(Boolean)
      .map(text => '<p>' + escapeHtml(text).replaceAll('\n', '<br>') + '</p>').join('\n');
    return file('html', 'text/html', '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta name="robots" content="noindex"><title>' + title + '</title><style>body{font:18px/1.6 system-ui;color:#182c40;max-width:42em;margin:6vh auto;padding:0 5vw;overflow-wrap:anywhere}h1{line-height:1.15}a{background:#144c53;color:white;padding:10px 18px;border-radius:8px;display:inline-block}</style>' +
      '<main><strong>CLOR</strong><h1>' + title + '</h1>' + paragraphs + '<a href="' + escapeHtml(link) + '">Request a demo</a></main></html>');
  }
  if (item.source === 'email') {
    const subject = first.startsWith('Subject: ') ? first.slice(9) : 'CLOR walkthrough';
    const message = first.startsWith('Subject: ') ? rest.join('\n').trim() + '\n\n' + link : item.copy;
    // Encoded words may not exceed 75 characters. Split on code point boundaries.
    const encoded = (subject.match(/.{1,10}/gu) || ['CLOR']).map(s => '=?UTF-8?B?' + utf8(s) + '?=').join('\r\n ');
    return file('eml', 'message/rfc822', ['X-Unsent: 1', 'Subject: ' + encoded, 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
      utf8(message.replace(/\r?\n/g, '\r\n')).match(/.{1,76}/g).join('\r\n'), ''].join('\r\n'));
  }
  return file('txt', 'text/plain', item.copy);
}
