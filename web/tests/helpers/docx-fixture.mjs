// A real one-entry .docx for tests: word/document.xml, deflated, with
// a correct CRC. Each line of `text` is a paragraph. `size`: how many bytes the
// file has, as when it holds a photo.
import { crc32, deflateRawSync } from "node:zlib";

/**
 * @param {string} text
 * @param {{ size?: number }} [options]
 * @returns {Buffer}
 */
export function docxFixture(text, { size } = {}) {
  const xml = Buffer.from(`<w:document><w:body>${text.split("\n").map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
  const name = Buffer.from("word/document.xml");
  const data = deflateRawSync(xml);
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(xml), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(xml.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);
  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(xml), 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(xml.length, 24);
  central.writeUInt16LE(name.length, 28);
  name.copy(central, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  const whole = local.length + data.length + central.length + eocd.length;
  const photo = Buffer.alloc((size ?? whole) - whole);
  eocd.writeUInt32LE(local.length + data.length + photo.length, 16);
  return Buffer.concat([local, data, photo, central, eocd]);
}
