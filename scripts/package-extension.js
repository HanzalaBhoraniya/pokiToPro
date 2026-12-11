/**
 * Poki to Pro — Zero-Dependency Store Extension Packager (scripts/package-extension.js)
 *
 * 1. Validates extension/manifest.json:
 *    - Verifies manifest_version === 3
 *    - Confirms "<all_urls>" is NOT present anywhere in manifest.json
 *    - Confirms all declared icon files (16, 32, 48, 128) exist on disk
 *    - Verifies extension/config.js uses an https:// production SERVER_URL
 * 2. Packages all files inside extension/ (excluding .DS_Store, Thumbs.db, .git*, *.map)
 *    into dist/poki-to-pro-extension.zip with manifest.json at the archive root.
 * 3. Outputs the final .zip size and store-ready confirmation.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const EXT_DIR = path.join(ROOT_DIR, 'extension');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const OUTPUT_ZIP = path.join(DIST_DIR, 'poki-to-pro-extension.zip');

function fail(msg) {
  console.error(`\x1b[31m[PACKAGE:EXT ERROR]\x1b[0m ${msg}`);
  process.exit(1);
}

// ----------------------------------------------------------------------------
// 1. Validate extension/manifest.json & extension/config.js
// ----------------------------------------------------------------------------
const manifestPath = path.join(EXT_DIR, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  fail('extension/manifest.json not found.');
}

const rawManifest = fs.readFileSync(manifestPath, 'utf8');
let manifest;
try {
  manifest = JSON.parse(rawManifest);
} catch (err) {
  fail(`Invalid JSON in extension/manifest.json: ${err.message}`);
}

if (manifest.manifest_version !== 3) {
  fail(`Expected manifest_version === 3, got ${manifest.manifest_version}`);
}

if (rawManifest.includes('<all_urls>')) {
  fail('Store validation failed: "<all_urls>" must not appear in extension/manifest.json.');
}

const requiredIconSizes = ['16', '32', '48', '128'];
if (!manifest.icons || typeof manifest.icons !== 'object') {
  fail('manifest.icons is missing.');
}
for (const size of requiredIconSizes) {
  const relIcon = manifest.icons[size];
  if (!relIcon) {
    fail(`manifest.icons["${size}"] is missing.`);
  }
  const fullIconPath = path.join(EXT_DIR, relIcon);
  if (!fs.existsSync(fullIconPath)) {
    fail(`Declared icon file does not exist on disk: extension/${relIcon}`);
  }
}

if (manifest.action && manifest.action.default_icon) {
  for (const size of requiredIconSizes) {
    const relActionIcon = manifest.action.default_icon[size];
    if (!relActionIcon) {
      fail(`manifest.action.default_icon["${size}"] is missing.`);
    }
    const fullActionIconPath = path.join(EXT_DIR, relActionIcon);
    if (!fs.existsSync(fullActionIconPath)) {
      fail(`Declared action icon file does not exist on disk: extension/${relActionIcon}`);
    }
  }
}

const configPath = path.join(EXT_DIR, 'config.js');
if (!fs.existsSync(configPath)) {
  fail('extension/config.js not found.');
}
const rawConfig = fs.readFileSync(configPath, 'utf8');
if (!/https:\/\/[a-zA-Z0-9.-]+/.test(rawConfig) || /http:\/\/localhost/.test(rawConfig)) {
  fail('extension/config.js must use an https:// production URL and must not reference http://localhost.');
}

// Validate local game thumbnail assets declared in extension/data/fallback-games.json
const fallbackGamesPath = path.join(EXT_DIR, 'data', 'fallback-games.json');
let bundledGameThumbsCount = 0;
if (fs.existsSync(fallbackGamesPath)) {
  let fallbackGames = [];
  try {
    fallbackGames = JSON.parse(fs.readFileSync(fallbackGamesPath, 'utf8'));
  } catch (err) {
    fail(`Invalid JSON in extension/data/fallback-games.json: ${err.message}`);
  }
  for (const g of fallbackGames) {
    if (g && typeof g.thumbnail === 'string' && g.thumbnail.startsWith('/assets/games/')) {
      const relAsset = g.thumbnail.replace(/^\//, '');
      const fullAssetPath = path.join(EXT_DIR, relAsset);
      if (!fs.existsSync(fullAssetPath)) {
        fail(`Missing bundled game thumbnail on disk: extension/${relAsset}`);
      }
      bundledGameThumbsCount += 1;
    }
  }
}

// ----------------------------------------------------------------------------
// 2. Collect extension files (excluding .DS_Store, Thumbs.db, .git*, *.map)
// ----------------------------------------------------------------------------
function shouldExclude(fileName) {
  if (fileName === '.DS_Store' || fileName === 'Thumbs.db') return true;
  if (fileName.startsWith('.git')) return true;
  if (fileName.endsWith('.map')) return true;
  return false;
}

function collectFiles(dir, baseDir = dir, list = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (shouldExclude(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath, baseDir, list);
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).split(path.sep).join('/');
      list.push({ fullPath, relPath });
    }
  }
  return list;
}

const files = collectFiles(EXT_DIR);
// Ensure manifest.json is placed first at the root of the archive
files.sort((a, b) => {
  if (a.relPath === 'manifest.json') return -1;
  if (b.relPath === 'manifest.json') return 1;
  return a.relPath.localeCompare(b.relPath);
});

if (!files.some((f) => f.relPath === 'manifest.json')) {
  fail('manifest.json missing from collected archive entries.');
}

// ----------------------------------------------------------------------------
// 3. Zero-Dependency PKZIP Archive Builder (DEFLATE + CRC-32)
// ----------------------------------------------------------------------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function buildZipBuffer(fileEntries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const item of fileEntries) {
    const rawData = fs.readFileSync(item.fullPath);
    const stat = fs.statSync(item.fullPath);
    const { dosTime, dosDate } = toDosDateTime(stat.mtime);
    const crc = crc32(rawData);
    const deflated = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const compData = useDeflate ? deflated : rawData;
    const method = useDeflate ? 8 : 0;
    const nameBuf = Buffer.from(item.relPath, 'utf8');

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // Signature
    localHeader.writeUInt16LE(20, 4); // Version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8); // Compression method
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length
    nameBuf.copy(localHeader, 30);

    localChunks.push(localHeader, compData);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Signature
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra field length
    centralHeader.writeUInt16LE(0, 32); // File comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE(0, 38); // External file attributes
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header
    nameBuf.copy(centralHeader, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + compData.length;
  }

  const centralDirBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // Number of this disk
  eocd.writeUInt16LE(0, 6); // Disk where central directory starts
  eocd.writeUInt16LE(fileEntries.length, 8);
  eocd.writeUInt16LE(fileEntries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localChunks, centralDirBuf, eocd]);
}

fs.mkdirSync(DIST_DIR, { recursive: true });
const zipBuffer = buildZipBuffer(files);
fs.writeFileSync(OUTPUT_ZIP, zipBuffer);

const sizeKb = (zipBuffer.length / 1024).toFixed(2);
console.log('----------------------------------------------------------------------');
console.log('\x1b[32m✓ Poki to Pro — Store Extension Package Validated & Built\x1b[0m');
console.log(`  • Manifest Version : MV${manifest.manifest_version} (${manifest.name} v${manifest.version})`);
console.log(`  • Production Server: ${rawConfig.match(/https:\/\/[a-zA-Z0-9.-]+/)[0]}`);
console.log(`  • Bundled Covers   : ${bundledGameThumbsCount} game thumbnails (extension/assets/games/*)`);
console.log(`  • Packaged Files   : ${files.length} files (manifest.json at archive root)`);
console.log(`  • Output Archive   : dist/poki-to-pro-extension.zip (${sizeKb} KB / ${zipBuffer.length} bytes)`);
console.log('  • Ready to upload to Microsoft Edge Partner Center & Chrome Web Store!');
console.log('----------------------------------------------------------------------');
