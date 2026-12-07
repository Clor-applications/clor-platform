import { TextDecoder } from 'node:util';

export const MAX_REPOSITORY_PREVIEW = 512 * 1024;

const IMAGES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif' };
const decoder = new TextDecoder('utf-8', { fatal: true });

export function repositoryPreview(path: string, content: Buffer) {
  if (content.length > MAX_REPOSITORY_PREVIEW) return { kind: 'large' as const, size: content.length };
  const extension = path.split('.').pop()?.toLowerCase() || '';
  const mime = Object.hasOwn(IMAGES, extension) ? IMAGES[extension] : undefined;
  if (mime) return { kind: 'image' as const, size: content.length, mime, content: content.toString('base64') };
  try {
    const text = decoder.decode(content);
    if (!/[\u0000-\u0008\u000e-\u001f]/.test(text)) {
      return { kind: extension === 'md' || extension === 'mdx' ? 'document' as const : 'text' as const, size: content.length, content: text };
    }
  } catch {
    /* Binary files can still be listed and explained. */
  }
  return { kind: 'binary' as const, size: content.length };
}
