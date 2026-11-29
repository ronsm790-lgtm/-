import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateSync, inflateRawSync } from 'node:zlib';
import {
  buildImageDocxBytes,
  buildImagePdfBytes,
  computeA4FitDimensions,
  dataUrlToPngBytesAndSize,
} from './imageDocumentBuilder.ts';

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcVal = crc32(crcInput) >>> 0;
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a genuine valid PNG Data URL with exact dimensions and CRC-verified chunks.
 */
function makeRealPngDataUrl(width: number, height: number, fillByte = 255): string {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowLen = 1 + width * 3;
  const raw = Buffer.alloc(rowLen * height, fillByte);
  for (let y = 0; y < height; y++) {
    raw[y * rowLen] = 0; // filter type None
  }
  const idat = deflateSync(raw);

  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

function readZipEntries(zipBytes: Uint8Array): Map<string, Buffer> {
  const buf = Buffer.from(zipBytes);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'EOCD record must exist in .docx zip');
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const entries = new Map<string, Buffer>();
  for (let idx = 0; idx < totalEntries; idx++) {
    assert.equal(buf.readUInt32LE(cdOffset), 0x02014b50);
    const compressionMethod = buf.readUInt16LE(cdOffset + 10);
    const compressedSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
    const name = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compressedSize);
    const content = compressionMethod === 8 ? inflateRawSync(rawSlice) : Buffer.from(rawSlice);
    entries.set(name, content);

    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

test('dataUrlToPngBytesAndSize decodes PNG bytes and reads exact IHDR dimensions', () => {
  const url = makeRealPngDataUrl(420, 594, 240);
  const parsed = dataUrlToPngBytesAndSize(url);
  assert.equal(parsed.widthPx, 420);
  assert.equal(parsed.heightPx, 594);
  assert.equal(parsed.bytes[0], 0x89);
  assert.equal(parsed.bytes[1], 0x50);
  assert.equal(parsed.bytes[2], 0x4e);
  assert.equal(parsed.bytes[3], 0x47);
});

test('dataUrlToPngBytesAndSize throws on non-PNG input', () => {
  assert.throws(() => dataUrlToPngBytesAndSize('not-a-data-url'));
  const badBytes = `data:image/png;base64,${Buffer.from('hello world').toString('base64')}`;
  assert.throws(() => dataUrlToPngBytesAndSize(badBytes));
});

test('computeA4FitDimensions fits portrait & landscape images symmetrically within A4 margins', () => {
  const portrait = computeA4FitDimensions(1748, 2480, 'portrait', 4);
  assert.equal(portrait.pageWidthMm, 210);
  assert.equal(portrait.pageHeightMm, 297);
  assert.ok(portrait.widthMm <= 202.01 && portrait.heightMm <= 289.01);
  assert.ok(Math.abs(portrait.xMm * 2 + portrait.widthMm - 210) < 0.001);
  assert.ok(Math.abs(portrait.yMm * 2 + portrait.heightMm - 297) < 0.001);
  assert.ok(portrait.docxWidthPx > 700 && portrait.docxHeightPx > 1000);

  const landscape = computeA4FitDimensions(2480, 1748, 'landscape', 4);
  assert.equal(landscape.pageWidthMm, 297);
  assert.equal(landscape.pageHeightMm, 210);
  assert.ok(landscape.widthMm <= 289.01 && landscape.heightMm <= 202.01);
  assert.ok(landscape.docxWidthPx > landscape.docxHeightPx);
});

test('buildImagePdfBytes outputs a valid multi-page %PDF- document', () => {
  const page1 = makeRealPngDataUrl(420, 594, 240);
  const page2 = makeRealPngDataUrl(420, 594, 200);
  const pdfBytes = buildImagePdfBytes([page1, page2], 'portrait', 4);

  const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
  assert.equal(header, '%PDF-');
  const text = Buffer.from(pdfBytes).toString('latin1');
  assert.ok(text.includes('/Count 2'), 'Expected 2-page PDF structure');
});

test('buildImageDocxBytes outputs a valid OOXML .docx with landscape orientation and embedded PNGs', async () => {
  const page1 = makeRealPngDataUrl(594, 420, 240);
  const page2 = makeRealPngDataUrl(594, 420, 200);
  const docxBytes = await buildImageDocxBytes([page1, page2], 'landscape', 4);

  assert.equal(docxBytes[0], 0x50); // 'P'
  assert.equal(docxBytes[1], 0x4b); // 'K'
  assert.equal(docxBytes[2], 0x03);
  assert.equal(docxBytes[3], 0x04);

  const entries = readZipEntries(docxBytes);
  const docXml = entries.get('word/document.xml')?.toString('utf8');
  assert.ok(docXml, 'word/document.xml must exist');
  assert.ok(docXml.includes('w:orient="landscape"'), 'Expected landscape orientation attribute');
  const pgSzMatch = docXml.match(/w:pgSz[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/);
  assert.ok(pgSzMatch, 'Expected w:pgSz element with width and height');
  assert.ok(
    Number(pgSzMatch[1]) > Number(pgSzMatch[2]),
    `Landscape width twips (${pgSzMatch[1]}) must exceed height twips (${pgSzMatch[2]})`
  );

  const drawings = docXml.match(/<w:drawing>/g) ?? [];
  assert.equal(drawings.length, 2, 'Expected 2 drawing blocks (1 per page)');

  const mediaFiles = Object.keys(Object.fromEntries(entries)).filter((k) =>
    k.startsWith('word/media/')
  );
  assert.equal(mediaFiles.length, 2, 'Expected 2 distinct embedded PNG page images in word/media/');
});
