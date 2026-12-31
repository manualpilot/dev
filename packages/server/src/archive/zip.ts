import { constants, crc32, deflateRawSync } from "node:zlib";

/** Something that goes in a ZIP archive. */
export interface ZipEntry {
  /** Separated by "/", and with one at the end for a directory. */
  path: string;
  /** What it is, and who may do what with it, as Unix has that. */
  mode: number;
  /** In milliseconds. */
  modified: number;
  /** Where a link leads to, or nothing for a directory. */
  content: Uint8Array | FileContent;
}

export interface FileContent {
  /** In bytes. There can be less by the time that it is read, but not more. */
  size: number;
  read: () => Iterable<Uint8Array>;
}

/** How the format has what is in an entry. */
interface Description {
  method: typeof STORE | typeof DEFLATE;
  flags: number;
  crc: number;
  compressed: number;
  size: number;
}

/** In place of a number that has no room there, and comes later with more of that. */
const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;

/** In bytes. A file can take a little more room than its size, if it cannot be made smaller. */
const LARGE = 0xf0000000;

const STORE = 0;
const DEFLATE = 8;

const UTF_8 = 0x0800;
/** The checksum and the sizes come after the content. */
const SIZES_AFTER = 0x0008;

/** The versions of the format that it takes to read an entry. The second one is for what is large. */
const VERSION = 20;
const LARGE_VERSION = 45;
/** Tells that the modes are those of Unix. */
const UNIX = 0x0300;

/** Makes a ZIP archive bit by bit, so that it never is in the memory as a whole. */
export function* zip(entries: Iterable<ZipEntry>): Generator<Uint8Array> {
  let offset = 0;
  const track = (bytes: Uint8Array) => {
    offset += bytes.length;
    return bytes;
  };

  /** What the end of the archive has about each entry. */
  const index: Uint8Array[] = [];
  for (const { path, mode, modified, content } of entries) {
    const start = offset;
    const name = Buffer.from(path);
    const isFile = !(content instanceof Uint8Array);
    const isLarge = isFile && content.size >= LARGE;
    const about: Description = isFile
      ? { method: DEFLATE, flags: UTF_8 | SIZES_AFTER, crc: 0, compressed: 0, size: 0 }
      : {
          ...{ method: STORE, flags: UTF_8, crc: crc32(content) },
          ...{ compressed: content.length, size: content.length },
        };

    const largeSizes = isLarge ? pack([2, 1], [2, 16], [8, 0], [8, 0]) : pack();
    yield track(
      Buffer.concat([pack([4, 0x04034b50]), ...describe(name, modified, about, largeSizes, isLarge)]),
    );
    if (isFile) {
      const contentStart = offset;
      for (const chunk of content.read()) {
        about.crc = crc32(chunk, about.crc);
        about.size += chunk.length;
        // It ends at a whole byte, so that the next one can come right after it.
        yield track(deflateRawSync(chunk, { finishFlush: constants.Z_SYNC_FLUSH }));
      }
      yield track(deflateRawSync(new Uint8Array()));
      about.compressed = offset - contentStart;
      const width = isLarge ? 8 : 4;
      yield track(pack([4, 0x08074b50], [4, about.crc], [width, about.compressed], [width, about.size]));
    } else yield track(content);

    const isFar = isLarge || start >= MAX_32;
    const largeNumbers = isFar
      ? pack([2, 1], [2, 24], [8, about.size], [8, about.compressed], [8, start])
      : pack();
    const [description, ...names] = describe(name, modified, about, largeNumbers, isFar);
    index.push(
      Buffer.concat([
        pack([4, 0x02014b50], [2, UNIX | LARGE_VERSION]),
        description,
        // There is no comment, and the archive has only one part.
        pack([2, 0], [2, 0], [2, 0], [2, 0], [2, mode], [4, isFar ? MAX_32 : start]),
        ...names,
      ]),
    );
  }

  const start = offset;
  for (const entry of index) yield track(entry);
  const size = offset - start;
  const count = index.length;
  if (count >= MAX_16 || start >= MAX_32 || size >= MAX_32) {
    const end = offset;
    yield pack(
      ...([
        [4, 0x06064b50],
        [8, 44],
        [2, UNIX | LARGE_VERSION],
        [2, LARGE_VERSION],
        [4, 0],
        [4, 0],
      ] as const),
      ...([
        [8, count],
        [8, count],
        [8, size],
        [8, start],
      ] as const),
      ...([
        [4, 0x07064b50],
        [4, 0],
        [8, end],
        [4, 1],
      ] as const),
    );
  }
  const shortCount = Math.min(count, MAX_16);
  yield pack(
    ...([
      [4, 0x06054b50],
      [2, 0],
      [2, 0],
      [2, shortCount],
      [2, shortCount],
    ] as const),
    ...([
      [4, Math.min(size, MAX_32)],
      [4, Math.min(start, MAX_32)],
      [2, 0],
    ] as const),
  );
}

/** What an entry has both before its content and in the index. The large numbers are in the place of the usual ones. */
function describe(
  name: Uint8Array,
  modified: number,
  { method, flags, crc, compressed, size }: Description,
  largeNumbers: Uint8Array,
  isLarge: boolean,
): [Uint8Array, ...Uint8Array[]] {
  // The usual time has no time zone. This one is in seconds, for as long as those fit.
  const seconds = Math.min(Math.max(Math.floor(modified / 1000), 0), 0x7fffffff);
  const extra = Buffer.concat([largeNumbers, pack([2, 0x5455], [2, 5], [1, 1], [4, seconds])]);
  return [
    pack(
      ...([
        [2, isLarge ? LARGE_VERSION : VERSION],
        [2, flags],
        [2, method],
        [4, toDosTime(modified)],
      ] as const),
      ...([
        [4, crc],
        [4, isLarge ? MAX_32 : compressed],
        [4, isLarge ? MAX_32 : size],
      ] as const),
      ...([
        [2, name.length],
        [2, extra.length],
      ] as const),
    ),
    name,
    extra,
  ];
}

/** The date and the time in the time zone of the server, in the years that the format has. */
function toDosTime(modified: number) {
  const time = new Date(modified);
  const year = Math.min(Math.max(time.getFullYear(), 1980), 2107) - 1980;
  const date = (year << 9) | ((time.getMonth() + 1) << 5) | time.getDate();
  // It only has even seconds.
  const clock = (time.getHours() << 11) | (time.getMinutes() << 5) | (time.getSeconds() >> 1);
  return date * 0x10000 + clock;
}

/** Puts numbers one after the other, each with how many bytes it takes. */
function pack(...numbers: (readonly [width: 1 | 2 | 4 | 8, value: number])[]) {
  const bytes = Buffer.alloc(numbers.reduce((total, [width]) => total + width, 0));
  let offset = 0;
  for (const [width, value] of numbers) {
    if (width === 8) bytes.writeBigUInt64LE(BigInt(value), offset);
    else bytes.writeUIntLE(value, offset, width);
    offset += width;
  }
  return bytes;
}
