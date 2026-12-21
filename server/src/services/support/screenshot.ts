import { z } from 'zod';

// The browser sends only its reduced JPEG preview, never the selected file.
// Bound both the encoded request and the work done by the decoder.
const limit = 600 * 1024;
export const screenshotInput = z.strictObject({
  allow: z.literal(true, { error: 'Confirm sharing the screenshot or remove it.' }),
  photo: z.string().min(4).max(limit * 4 / 3, 'Crop the screenshot to a smaller area.'),
});

export async function cleanScreenshot(photo: string) {
  const bytes = Buffer.from(photo, 'base64');
  if (bytes.toString('base64') !== photo || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) return null;
  const { default: sharp } = await import('sharp');
  try {
    const image = sharp(bytes, { limitInputPixels: 2048 ** 2, failOn: 'warning' });
    const meta = await image.metadata();
    if (meta.format !== 'jpeg' || meta.width > 2048 || meta.height > 2048) return null;
    // Decode and re-encode. Drop original metadata, file name and trailing content.
    const clean = await image.autoOrient().jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer();
    return clean.length <= 1024 * 1024 ? clean : null;
  } catch {
    return null;
  }
}
