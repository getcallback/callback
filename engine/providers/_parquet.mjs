// @ts-check
// Reads a few columns out of a remote Parquet file without downloading the rest of it.
//
// A Parquet file keeps each column of each row group in one block and says where the blocks are in
// a footer at its end, so title, place and date can be read from a file whose job texts alone
// weigh gigabytes. Covers what the job index in stapply.mjs is made of: flat columns of text and
// booleans, zstd, plain or dictionary-encoded. Anything else throws, so a changed file is an error
// and never a wrong job.
import { zstdDecompressSync } from 'node:zlib';

/** @typedef {(range: string) => Promise<Buffer>} ReadRange `range` as in an HTTP Range header, without its unit */
/** @typedef {{ type: number, codec: number, values: number, start: number, end: number, optional: boolean }} Column */

const BOOLEAN = 0;
const TEXT = 6;
const ZSTD = 6;

/** Thrift's compact encoding, which the footer and page headers use: a struct becomes { [field id]: value }. */
class Thrift {
  /** @param {Buffer} bytes @param {number} at */
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  varint() {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = this.bytes[this.at++];
      if (byte === undefined) throw new Error('parquet: the metadata ends early');
      value += (byte & 127) * scale;
      if (byte < 128) return value;
    }
  }

  int() {
    const n = this.varint();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  }

  /** @param {number} type @returns {any} */
  value(type) {
    if (type === 1 || type === 2) return type === 1;
    if (type === 3) return this.bytes.readInt8(this.at++);
    if (type >= 4 && type <= 6) return this.int();
    if (type === 7) return this.bytes.readDoubleLE((this.at += 8) - 8);
    if (type === 8) {
      const length = this.varint();
      return this.bytes.subarray(this.at, (this.at += length));
    }
    if (type === 9 || type === 10) {
      const head = this.bytes[this.at++];
      const length = head >> 4 === 15 ? this.varint() : head >> 4;
      return Array.from({ length }, () => ((head & 15) <= 2 ? this.bytes[this.at++] === 1 : this.value(head & 15)));
    }
    if (type === 12) return this.struct();
    throw new Error(`parquet: unknown metadata type ${type}`);
  }

  struct() {
    /** @type {Record<number, any>} */
    const fields = {};
    for (let id = 0; ;) {
      const head = this.bytes[this.at++];
      if (head === undefined) throw new Error('parquet: the metadata ends early');
      if (head === 0) return fields;
      id = head >> 4 ? id + (head >> 4) : this.int();
      fields[id] = this.value(head & 15);
    }
  }
}

/** Parquet's mix of repeated and bit-packed whole numbers. @param {Buffer} bytes @param {number} width bits in each @param {number} count */
function numbers(bytes, width, count) {
  const reader = new Thrift(bytes);
  /** @type {number[]} */
  const out = [];
  while (out.length < count) {
    const head = reader.varint();
    if (head % 2) {
      const packed = (head - 1) / 2 * 8;
      for (let i = 0; i < packed; i++) {
        let value = 0;
        for (let bit = 0; bit < width; bit++) {
          const at = i * width + bit;
          value += ((bytes[reader.at + (at >> 3)] >> (at & 7)) & 1) * 2 ** bit;
        }
        if (out.length < count) out.push(value);
      }
      reader.at += packed * width / 8;
    } else {
      const size = Math.ceil(width / 8);
      const value = size ? bytes.readUIntLE(reader.at, size) : 0;
      reader.at += size;
      for (let i = 0; i < head / 2 && out.length < count; i++) out.push(value);
    }
  }
  return out;
}

/** @param {Buffer} bytes @param {number} type @param {number} count */
function plain(bytes, type, count) {
  if (type === BOOLEAN) return Array.from({ length: count }, (_, i) => Boolean((bytes[i >> 3] >> (i & 7)) & 1));
  let at = 0;
  return Array.from({ length: count }, () => {
    const length = bytes.readUInt32LE(at);
    return bytes.toString('utf8', at + 4, (at += 4 + length));
  });
}

/** @param {Buffer} bytes @param {Column} column @returns {Array<string | boolean | null>} */
function decode(bytes, { type, values, optional }) {
  /** @type {Array<string | boolean>} */
  let dictionary = [];
  /** @type {Array<string | boolean | null>} */
  const out = [];
  for (let at = 0; out.length < values;) {
    const header = new Thrift(bytes, at);
    const { 1: kind, 3: size, 5: v1, 7: words, 8: v2 } = header.struct();
    const page = bytes.subarray(header.at, (at = header.at + size));
    if (kind === 2) {
      dictionary = plain(zstdDecompressSync(page), type, words[1]);
      continue;
    }
    const info = v1 ?? v2;
    if (!info) throw new Error(`parquet: unknown page kind ${kind}`);
    /** @type {number[] | null} which rows have a value */
    let present = null;
    let body;
    if (v1) {
      body = zstdDecompressSync(page);
      if (optional) {
        const length = body.readUInt32LE(0);
        present = numbers(body.subarray(4, 4 + length), 1, info[1]);
        body = body.subarray(4 + length);
      }
    } else {
      const levels = info[5] + info[6];
      if (optional) present = numbers(page.subarray(info[6], levels), 1, info[1]);
      body = info[7] === false ? page.subarray(levels) : page.length > levels ? zstdDecompressSync(page.subarray(levels)) : Buffer.alloc(0);
    }
    const count = present ? present.reduce((sum, bit) => sum + bit, 0) : info[1];
    const encoding = v1 ? info[2] : info[4];
    /** @type {Array<string | boolean>} */
    let found;
    if (!count) found = [];
    else if (encoding === 0) found = plain(body, type, count);
    else if (encoding === 2 || encoding === 8) found = numbers(body.subarray(1), body[0], count).map((n) => dictionary[n]);
    else if (encoding === 3 && type === BOOLEAN) found = numbers(body.subarray(4), 1, count).map(Boolean);
    else throw new Error(`parquet: unknown encoding ${encoding}`);
    let next = 0;
    if (present) for (const bit of present) out.push(bit ? found[next++] : null);
    else for (const value of found) out.push(value);
  }
  return out;
}

/**
 * @param {ReadRange} read
 * @returns {Promise<Array<{ rows: number, columns: (names: string[]) => Promise<Record<string, Array<any>>> }>>} the file's row groups
 */
export async function openParquet(read) {
  const tail = await read('-8');
  if (tail.toString('latin1', 4) !== 'PAR1') throw new Error('parquet: this is not a Parquet file');
  const { 2: schema, 4: groups } = new Thrift(await read(`-${tail.readUInt32LE(0) + 8}`)).struct();
  const optional = new Set(schema.filter((/** @type {any} */ field) => field[3] === 1).map((/** @type {any} */ field) => String(field[4])));
  return groups.map((/** @type {any} */ group) => {
    /** @type {Map<string, Column>} */
    const known = new Map(group[1].map((/** @type {any} */ { 3: meta }) => {
      const start = Math.min(meta[9], meta[11] || Infinity);
      return [meta[3].join('.'), { type: meta[1], codec: meta[4], values: meta[5], start, end: start + meta[7], optional: optional.has(meta[3].join('.')) }];
    }));
    return {
      rows: group[3],
      /** Columns that sit together are read in one request, so ask for neighbours together. */
      async columns(names) {
        const wanted = names.map((name) => {
          const column = known.get(name);
          if (!column) throw new Error(`parquet: there is no "${name}" column`);
          if (column.codec !== ZSTD || (column.type !== TEXT && column.type !== BOOLEAN)) throw new Error(`parquet: "${name}" is stored in a way this cannot read`);
          return { name, column };
        });
        const from = Math.min(...wanted.map(({ column }) => column.start));
        const bytes = await read(`${from}-${Math.max(...wanted.map(({ column }) => column.end)) - 1}`);
        return Object.fromEntries(wanted.map(({ name, column }) => [name, decode(bytes.subarray(column.start - from, column.end - from), column)]));
      },
    };
  });
}
