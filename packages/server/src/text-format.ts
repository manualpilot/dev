/** How a text is written in its file, which stays the same when it changes. */
export interface Format {
  bom: boolean;
  lineEnd: "\n" | "\r\n";
}

/** In bytes. The editor gets slow with larger files. */
export const MAX_SIZE = 10 * 1024 * 1024;

/** Git also looks at this many bytes to tell whether a file is text. */
const SAMPLE_SIZE = 8000;

const BOM = "\uFEFF";

export function isText(bytes: Uint8Array) {
  return !bytes.subarray(0, SAMPLE_SIZE).includes(0);
}

export function decode(bytes: Uint8Array): { text: string; format: Format } {
  const raw = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const bom = raw.startsWith(BOM);
  const text = bom ? raw.slice(BOM.length) : raw;
  // In a file with both, the one that most lines have.
  const count = (lineEnd: RegExp) => text.match(lineEnd)?.length ?? 0;
  const lineEnd = count(/\r\n/g) * 2 > count(/\n/g) ? "\r\n" : "\n";
  return { text: text.replace(/\r\n?/g, "\n"), format: { bom, lineEnd } };
}

export function encode(text: string, { bom, lineEnd }: Format) {
  return (bom ? BOM : "") + (lineEnd === "\n" ? text : text.replaceAll("\n", lineEnd));
}
