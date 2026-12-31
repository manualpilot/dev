import { crc32, inflateRawSync } from "node:zlib";

/** For tests. Reads what a ZIP archive has by the index at its end, and throws if that is not what is there. */
export function readZip(archive: Uint8Array) {
  const bytes = Buffer.from(archive);
  const read = (offset: number, width: 2 | 4 | 8) =>
    width === 8 ? Number(bytes.readBigUInt64LE(offset)) : bytes.readUIntLE(offset, width);
  const expectSignature = (offset: number, signature: number) => {
    if (read(offset, 4) !== signature) throw new Error(`There is no ${signature.toString(16)} at ${offset}`);
  };

  const end = bytes.length - 22;
  expectSignature(end, 0x06054b50);
  let [count, offset] = [read(end + 10, 2), read(end + 16, 4)];
  if (count === 0xffff || offset === 0xffffffff) {
    expectSignature(end - 20, 0x07064b50);
    const largeEnd = read(end - 12, 8);
    expectSignature(largeEnd, 0x06064b50);
    [count, offset] = [read(largeEnd + 32, 8), read(largeEnd + 48, 8)];
  }

  const entries = new Map<string, { mode: number; seconds: number; content: Buffer }>();
  for (; count > 0; count--) {
    expectSignature(offset, 0x02014b50);
    const [nameLength, extraLength] = [read(offset + 28, 2), read(offset + 30, 2)];
    const nameEnd = offset + 46 + nameLength;
    const path = bytes.toString("utf8", offset + 46, nameEnd);
    let [compressed, size, start] = [read(offset + 20, 4), read(offset + 24, 4), read(offset + 42, 4)];
    let extra = nameEnd;
    if (start === 0xffffffff) {
      if (read(extra, 2) !== 1) throw new Error(`The large numbers of '${path}' are missing`);
      [size, compressed, start] = [read(extra + 4, 8), read(extra + 12, 8), read(extra + 20, 8)];
      extra += 28;
    }
    if (read(extra, 2) !== 0x5455) throw new Error(`The time of '${path}' is missing`);

    expectSignature(start, 0x04034b50);
    const contentStart = start + 30 + read(start + 26, 2) + read(start + 28, 2);
    if (bytes.toString("utf8", start + 30, start + 30 + nameLength) !== path) {
      throw new Error(`Another entry is in the place of '${path}'`);
    }
    const stored = bytes.subarray(contentStart, contentStart + compressed);
    const content = read(offset + 10, 2) === 8 ? inflateRawSync(stored) : stored;
    if (content.length !== size || crc32(content) !== read(offset + 16, 4)) {
      throw new Error(`'${path}' is broken`);
    }
    if (entries.has(path)) throw new Error(`'${path}' is there twice`);
    entries.set(path, { mode: read(offset + 40, 2), seconds: read(extra + 5, 4), content });
    offset = nameEnd + extraLength;
  }
  return entries;
}
