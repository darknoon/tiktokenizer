/**
 * Images inline in the text, as data URIs in the chat template's image slot:
 * `<|content_image|>data:image/png;base64,...<|end_message|>`.
 *
 * An image is not tokens: the model gets one embedding per 40x40 pixel patch
 * of the image at its own resolution. Measured against Inkling 2's renderer.
 */
export const PATCH = 40;

/** Position id for an image patch in a token list */
export const IMAGE_TOKEN = -1;

export type InlineImage = {
  /** Where the data URI starts and ends in the text */
  start: number;
  end: number;
  format: "png" | "jpeg";
  /** Base64 of the image file */
  data: string;
  width: number;
  height: number;
  columns: number;
  rows: number;
};

const DATA_URI = /data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+=*)/g;

/** The bytes at the start of a base64 string */
function head(base64: string, bytes: number): Uint8Array {
  const chars = Math.min(base64.length, Math.ceil(bytes / 3) * 4);
  const binary = atob(base64.slice(0, chars - (chars % 4)));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** Width and height from a PNG or JPEG header, or null */
export function imageSize(
  format: "png" | "jpeg",
  base64: string
): { width: number; height: number } | null {
  if (format === "png") {
    const b = head(base64, 24);
    const view = new DataView(b.buffer);
    return b.length < 24
      ? null
      : { width: view.getUint32(16), height: view.getUint32(20) };
  }
  // JPEG: walk the segments to the start-of-frame marker
  const b = head(base64, 1 << 16);
  const view = new DataView(b.buffer);
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
    }
    i += 2 + view.getUint16(i + 2);
  }
  return null;
}

/** The images in `text`, in order. Data URIs it cannot read are left as text. */
export function findImages(text: string): InlineImage[] {
  if (!text.includes("data:image/")) return [];
  const images: InlineImage[] = [];
  for (const match of text.matchAll(DATA_URI)) {
    const format = match[1] as "png" | "jpeg";
    const data = match[2]!;
    let size: ReturnType<typeof imageSize> = null;
    try {
      size = imageSize(format, data);
    } catch {
      size = null;
    }
    if (!size || size.width === 0 || size.height === 0) continue;
    const start = match.index ?? 0;
    images.push({
      start,
      end: start + match[0].length,
      format,
      data,
      ...size,
      columns: Math.ceil(size.width / PATCH),
      rows: Math.ceil(size.height / PATCH),
    });
  }
  return images;
}
