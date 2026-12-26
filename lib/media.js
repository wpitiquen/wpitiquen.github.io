'use strict';
// Image uploads: the file type is decided by its actual bytes (never by the name or browser-sent type),
// SVG is refused (it can carry script), and camera metadata (EXIF/GPS location, XMP, comments) is removed
// so photos never leak where or when they were taken.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { MEDIA_DIR } = require('./store');
const { MEDIA_RE } = require('./util');

const MAX_IMAGE = 20 * 1024 * 1024;
const MAX_VIDEO = 60 * 1024 * 1024; // GitHub refuses files over 100 MB and warns above 50 MB

function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.length > 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'gif';
  // MP4 / QuickTime ("ftyp" box) and WebM (EBML header with a webm doctype)
  if (buf.length > 12 && buf.toString('latin1', 4, 8) === 'ftyp') return /^(avif|avis|heic|heix|mif1|msf1)$/.test(buf.toString('latin1', 8, 12)) ? null : 'mp4';
  if (buf.length > 40 && buf.readUInt32BE(0) === 0x1a45dfa3 && buf.toString('latin1', 0, 64).includes('webm')) return 'webm';
  if (buf.length > 64) {
    const sig = buf.toString('latin1', 0, 4);
    if (sig === 'wOF2') return 'woff2';
    if (sig === 'wOFF') return 'woff';
    if (sig === 'OTTO') return 'otf';
    if (buf.readUInt32BE(0) === 0x00010000 && buf.readUInt16BE(4) > 3 && buf.readUInt16BE(4) < 100) return 'ttf';
  }
  return null;
}

// Phones write the filming location into the "udta"/"meta" boxes of a video. Those boxes are blanked in
// place (same length, renamed "free"), so the offsets to the actual footage stay valid.
function stripMp4(buf) {
  const out = Buffer.from(buf);
  const walk = (start, end, depth) => {
    let i = start;
    while (i + 8 <= end) {
      let size = out.readUInt32BE(i);
      const type = out.toString('latin1', i + 4, i + 8);
      let head = 8;
      if (size === 1) {
        if (i + 16 > end) throw new Error('bad mp4');
        size = Number(out.readBigUInt64BE(i + 8)); head = 16;
      } else if (size === 0) size = end - i;
      if (size < head || i + size > end) throw new Error('bad mp4');
      if (depth > 0 && (type === 'udta' || type === 'meta')) { out.write('free', i + 4, 'latin1'); out.fill(0, i + head, i + size); }
      else if (depth === 0 && (type === 'meta' || type === 'uuid')) { out.write('free', i + 4, 'latin1'); out.fill(0, i + head, i + size); }
      else if (type === 'moov' || type === 'trak') walk(i + head, i + size, depth + 1);
      i += size;
    }
  };
  walk(0, out.length, 0);
  return out;
}

function stripJpeg(buf) {
  const out = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) throw new Error('bad jpeg');
    const marker = buf[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xda) { out.push(buf.subarray(i)); return Buffer.concat(out); } // start of scan: rest is image data
    if (marker >= 0xd0 && marker <= 0xd9) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error('bad jpeg');
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe; // EXIF/XMP, IPTC, comment
    if (!drop) out.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  throw new Error('bad jpeg');
}

function stripPng(buf) {
  const out = [buf.subarray(0, 8)];
  let i = 8;
  const DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) throw new Error('bad png');
    if (!DROP.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') return Buffer.concat(out);
  }
  throw new Error('bad png');
}

function stripWebp(buf) {
  const chunks = [];
  let i = 12;
  while (i + 8 <= buf.length) {
    const type = buf.toString('latin1', i, i + 4);
    const len = buf.readUInt32LE(i + 4);
    const end = i + 8 + len + (len & 1);
    if (i + 8 + len > buf.length) throw new Error('bad webp');
    if (type !== 'EXIF' && type !== 'XMP ') {
      let c = Buffer.from(buf.subarray(i, Math.min(end, buf.length)));
      if (type === 'VP8X') c[8] &= ~(0x08 | 0x04); // clear EXIF + XMP flags
      chunks.push(c);
    }
    i = end;
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length + 4, 4); head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

function processUpload(buf) {
  const ext = sniff(buf);
  if (!ext) { const e = new Error('That file type isn\'t supported. Use JPG, PNG, WebP or GIF images, MP4 or WebM videos, or WOFF2, WOFF, TTF or OTF fonts.'); e.status = 415; throw e; }
  if (!['mp4', 'webm'].includes(ext) && buf.length > MAX_IMAGE) { const e = new Error('Images and fonts must be 20 MB or smaller.'); e.status = 400; throw e; }
  let clean;
  try {
    clean = ext === 'jpg' ? stripJpeg(buf) : ext === 'png' ? stripPng(buf) : ext === 'webp' ? stripWebp(buf) : ext === 'mp4' ? stripMp4(buf) : buf;
  } catch {
    const e = new Error('That file looks damaged.'); e.status = 400; throw e;
  }
  const name = `${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(MEDIA_DIR, name), clean, { mode: 0o600 });
  return { name, size: clean.length };
}

function listMedia() {
  return fs.readdirSync(MEDIA_DIR).filter((f) => MEDIA_RE.test(f)).map((f) => {
    const st = fs.statSync(path.join(MEDIA_DIR, f));
    return { name: f, size: st.size, uploadedAt: st.mtime.toISOString() };
  }).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

function deleteMedia(name) {
  if (!MEDIA_RE.test(name)) return false;
  try { fs.unlinkSync(path.join(MEDIA_DIR, name)); return true; } catch { return false; }
}

module.exports = { MAX_VIDEO, stripMp4, processUpload, listMedia, deleteMedia, sniff, stripJpeg, stripPng, stripWebp };
