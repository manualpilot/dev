/** Puts a datagram in a stream, with its length before it. */
export function packDatagram(datagram: Uint8Array) {
  const packed = Buffer.alloc(2 + datagram.length);
  packed.writeUInt16BE(datagram.length);
  packed.set(datagram, 2);
  return packed;
}

/** Returns a function that takes the parts of a stream, and calls back with each datagram once all of it is there. */
export function unpackDatagrams(onDatagram: (datagram: Buffer) => void) {
  let rest = Buffer.alloc(0);
  return (part: Uint8Array) => {
    rest = Buffer.concat([rest, part]);
    while (rest.length >= 2 && rest.length >= 2 + rest.readUInt16BE()) {
      const end = 2 + rest.readUInt16BE();
      onDatagram(rest.subarray(2, end));
      rest = rest.subarray(end);
    }
  };
}
