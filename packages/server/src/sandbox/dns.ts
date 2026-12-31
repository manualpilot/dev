import { isHostName } from "./targets.ts";

const HEADER_LENGTH = 12;
const ADDRESS_TYPE = 1;
const INTERNET_CLASS = 1;
/** In seconds. A name has the same address for as long as the sandbox runs. */
const TIME_TO_LIVE = 60;

const NO_ERROR = 0;
const FORMAT_ERROR = 1;
const SERVER_FAILURE = 2;
const NO_SUCH_NAME = 3;

/**
 * Answers a DNS query with the IPv4 address that a function has for the name. That can also return undefined, if it has
 * no more addresses. For all else there is an answer without any, so that programs go on with the IPv4 address. Returns
 * undefined for what is not a query.
 */
export function answerQuery(query: Buffer, findAddress: (name: string) => string | undefined) {
  if (query.length < HEADER_LENGTH || query.readUInt8(2) & 0x80) return;
  const question = query.readUInt16BE(4) === 1 ? readQuestion(query) : undefined;
  if (!question) return createAnswer(query, HEADER_LENGTH, FORMAT_ERROR);
  const { name, type, end } = question;
  if (!isHostName(name)) return createAnswer(query, end, NO_SUCH_NAME);
  if (type !== ADDRESS_TYPE) return createAnswer(query, end, NO_ERROR);
  const address = findAddress(name);
  return createAnswer(query, end, address === undefined ? SERVER_FAILURE : NO_ERROR, address);
}

function readQuestion(query: Buffer) {
  const labels: string[] = [];
  let index = HEADER_LENGTH;
  while (index < query.length) {
    const length = query.readUInt8(index++);
    if (length === 0) {
      if (index + 4 > query.length) return;
      const name = labels.join(".").toLowerCase();
      return { name, type: query.readUInt16BE(index), end: index + 4 };
    }
    // A longer one is a pointer, which a question has no use for.
    if (length > 63 || index + length > query.length) return;
    labels.push(query.toString("latin1", index, index + length));
    index += length;
  }
}

/** The end is that of the question, which the answer has too. */
function createAnswer(query: Buffer, end: number, code: number, address?: string) {
  const start = Buffer.from(query.subarray(0, end));
  // It is an answer, and the server can look up other names for the client, if that asks for it.
  start.writeUInt16BE(0x8080 | (query.readUInt16BE(2) & 0x7900) | code, 2);
  start.writeUInt16BE(end > HEADER_LENGTH ? 1 : 0, 4);
  start.writeUInt16BE(address === undefined ? 0 : 1, 6);
  start.writeUInt32BE(0, 8);
  if (address === undefined) return start;
  const record = Buffer.alloc(16);
  // The name is the one in the question.
  record.writeUInt16BE(0xc000 | HEADER_LENGTH, 0);
  record.writeUInt16BE(ADDRESS_TYPE, 2);
  record.writeUInt16BE(INTERNET_CLASS, 4);
  record.writeUInt32BE(TIME_TO_LIVE, 6);
  record.writeUInt16BE(4, 10);
  record.set(address.split(".").map(Number), 12);
  return Buffer.concat([start, record]);
}
