// Images the user sends with a chat message, kept in the app's own folder so the chat can show them again.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png' } as const;
export interface ImageData {
  mediaType: keyof typeof TYPES;
  /** Base64, without the data URL prefix. */
  data: string;
}

/** Accepts only a JPEG or PNG whose content really is one. */
export function parseImage(dataUrl: string): ImageData {
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl);
  if (!m) throw new Error('invalid_image');
  const mediaType = m[1] as ImageData['mediaType'];
  const bytes = Buffer.from(m[2]!, 'base64');
  const magic = mediaType === 'image/png' ? [0x89, 0x50, 0x4e, 0x47] : [0xff, 0xd8, 0xff];
  if (bytes.length > MAX_BYTES) throw new Error('image_too_large');
  if (!magic.every((b, i) => bytes[i] === b)) throw new Error('invalid_image');
  return { mediaType, data: m[2]! };
}

export class Attachments {
  constructor(private dir: string) {}

  save(image: ImageData): string {
    mkdirSync(this.dir, { recursive: true });
    const name = `${randomUUID()}.${TYPES[image.mediaType]}`;
    writeFileSync(join(this.dir, name), Buffer.from(image.data, 'base64'), { mode: 0o600 });
    return name;
  }

  /** The image as a data URL, or null when it was cleaned up in Settings. */
  read(name: string): string | null {
    const m = /^[0-9a-f-]{36}\.(jpg|png)$/.exec(name);
    if (!m) return null;
    try {
      return `data:image/${m[1] === 'jpg' ? 'jpeg' : 'png'};base64,${readFileSync(join(this.dir, name)).toString('base64')}`;
    } catch {
      return null;
    }
  }
}
