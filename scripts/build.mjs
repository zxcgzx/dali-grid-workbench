import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {buildPortable} from './build-portable.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'app');
const types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.zip': 'application/zip', '.woff2': 'font/woff2'};
const blocked = new Set(['source', 'tests', 'docs', 'tools', 'reference', 'references', 'runtime', 'artifacts', 'node_modules', '__pycache__']);
const assets = {};

// Keep ZIP headers, compressed members and central-directory bytes untouched.
// Identical member payloads can then be stored once across the seven downloads.
function zipSegments(raw) {
  let end = -1;
  for (let at = raw.length - 22; at >= Math.max(0, raw.length - 65557); at--) {
    if (raw.readUInt32LE(at) === 0x06054b50 && at + 22 + raw.readUInt16LE(at + 20) === raw.length) { end = at; break; }
  }
  if (end < 0) return [raw];
  const count = raw.readUInt16LE(end + 10), centralSize = raw.readUInt32LE(end + 12), centralOffset = raw.readUInt32LE(end + 16);
  if (raw.readUInt16LE(end + 4) || raw.readUInt16LE(end + 6) || raw.readUInt16LE(end + 8) !== count || count === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff || centralOffset + centralSize !== end) return [raw];
  const members = []; let at = centralOffset;
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || raw.readUInt32LE(at) !== 0x02014b50) return [raw];
    const compressedSize = raw.readUInt32LE(at + 20), offset = raw.readUInt32LE(at + 42);
    if (compressedSize === 0xffffffff || offset === 0xffffffff || offset + 30 > centralOffset || raw.readUInt32LE(offset) !== 0x04034b50) return [raw];
    const payload = offset + 30 + raw.readUInt16LE(offset + 26) + raw.readUInt16LE(offset + 28);
    if (payload + compressedSize > centralOffset) return [raw];
    members.push({offset, payload, end: payload + compressedSize});
    at += 46 + raw.readUInt16LE(at + 28) + raw.readUInt16LE(at + 30) + raw.readUInt16LE(at + 32);
  }
  if (at !== centralOffset + centralSize) return [raw];
  const parts = []; let cursor = 0;
  for (const member of members.sort((a, b) => a.offset - b.offset)) {
    if (member.offset < cursor || member.payload < cursor) return [raw];
    if (member.payload > cursor) parts.push(raw.subarray(cursor, member.payload));
    if (member.end > member.payload) parts.push(raw.subarray(member.payload, member.end));
    cursor = member.end;
  }
  if (cursor < raw.length) parts.push(raw.subarray(cursor));
  if (!Buffer.concat(parts).equals(raw)) throw new Error('ZIP segmentation changed source bytes');
  return parts;
}

async function walk(dir, prefix = '') {
  const entries = await fs.readdir(dir, {withFileTypes: true});
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || blocked.has(entry.name) || entry.isSymbolicLink()) continue;
    const rel = prefix + entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { await walk(full, rel + '/'); continue; }
    if (!entry.isFile()) continue;
    const type = types[path.extname(entry.name).toLowerCase()];
    if (!type || entry.name === 'package.json' || entry.name === 'VERIFICATION.json' || entry.name === 'source_manifest.json' || entry.name === 'file16-evidence.json') continue;
    const bytes = await fs.readFile(full);
    if (bytes.length > 10000000) throw new Error('Unexpected oversized runtime asset: ' + rel);
    assets['/' + rel] = {type, hash: crypto.createHash('sha256').update(bytes).digest('hex'), body: bytes.toString('base64')};
  }
}

await walk(app);
for (const required of ['/index.html', '/state.js', '/service-client.js', '/request-transfer.js', '/benchmark.js', '/benchmark.css', '/operating-workflow.js', '/result-runtime.js', '/data/reference_result.json', '/operating-workflow.css', '/data/file16-operating-results.json', '/data/lbas-operating-results.json', '/data/file16-benchmark.json', '/dynamic-modeling.js', '/dispatch-presentation.js', '/dispatch-stream.js', '/dispatch-flow.js', '/dispatch-dom.js', '/data/case905.json', '/data/scenarios.json', '/data/model-spec.schema.json', '/data/features.json']) {
  if (!assets[required]) throw new Error('Required runtime asset is missing: ' + required);
}
let source = await fs.readFile(path.join(root, 'worker/index.js'), 'utf8');
const reviewImport = "import {handleReviewRequest} from './review-api.js';";
if (source.split(reviewImport).length !== 2) throw new Error('Expected one review API import');
const reviewSource = await fs.readFile(path.join(root, 'worker/review-api.js'), 'utf8');
if (/^\s*import\s/m.test(reviewSource)) throw new Error('Review API must remain self-contained for the Worker bundle');
source = source.replace(reviewImport, () => 'const {handleReviewRequest} = (() => {\n' + reviewSource.replace(/^export\s+/gm, '') + '\nreturn {handleReviewRequest};\n})();');
const releaseImport = "import {handleReleaseRequest} from './release-download.js';";
if (source.split(releaseImport).length !== 2) throw new Error('Expected one release download import');
const releaseSource = await fs.readFile(path.join(root, 'worker/release-download.js'), 'utf8');
if (/^\s*import\s/m.test(releaseSource)) throw new Error('Release handler must remain self-contained for the Worker bundle');
source = source.replace(releaseImport, () => 'const {handleReleaseRequest} = (() => {\n' + releaseSource.replace(/^export\s+/gm, '') + '\nreturn {handleReleaseRequest};\n})();');
const modelImport = "import {createModelEngine} from './model-engine.js';";
if (source.split(modelImport).length !== 2) throw new Error('Expected one current model engine import');
const modelSource = await fs.readFile(path.join(root, 'worker/model-engine.js'), 'utf8');
if (/^\s*import\s/m.test(modelSource)) throw new Error('Model engine must remain self-contained for the Worker bundle');
source = source.replace(modelImport, () => 'const {createModelEngine} = (() => {\n' + modelSource.replace(/^export\s+/gm, '') + '\nreturn {createModelEngine};\n})();');
const marker = '/*__AD_ASSETS__*/ {}';
if (source.split(marker).length !== 2) throw new Error('Expected one asset injection marker');
const partsMarker = '/*__AD_BINARY_PARTS__*/ {}';
if (source.split(partsMarker).length !== 2) throw new Error('Expected one binary-part injection marker');
const binaryParts = {}; let zipSourceBytes = 0, zipSegmentReferences = 0;
// Text assets do not need base64 wrapping inside a Worker module. Preserve their
// exact UTF-8 bytes while leaving the portable-file asset contract unchanged.
const workerAssets = Object.fromEntries(Object.entries(assets).map(([name, asset]) => {
  if (asset.type === 'application/zip') {
    const raw = Buffer.from(asset.body, 'base64'); zipSourceBytes += raw.length;
    const parts = zipSegments(raw).map(part => {
      const id = crypto.createHash('sha256').update(part).digest('hex');
      const body = part.toString('base64');
      if (binaryParts[id] !== undefined && binaryParts[id] !== body) throw new Error('Binary segment hash collision');
      binaryParts[id] = body; zipSegmentReferences++;
      return id;
    });
    return [name, {type: asset.type, hash: asset.hash, encoding: 'segments', byteLength: raw.length, parts}];
  }
  if (!/^(text\/|application\/(?:json|geo\+json)|image\/svg)/.test(asset.type)) return [name, asset];
  const raw = Buffer.from(asset.body, 'base64'), body = raw.toString('utf8');
  if (!Buffer.from(body, 'utf8').equals(raw)) throw new Error('Invalid UTF-8 text asset: ' + name);
  return [name, {...asset, body, encoding: 'utf8'}];
}));
const output = source.replace(marker, () => JSON.stringify(workerAssets)).replace(partsMarker, () => JSON.stringify(binaryParts));
await fs.mkdir(path.join(root, 'dist/server'), {recursive: true});
const workerPath = path.join(root, 'dist/server/index.js');
await fs.writeFile(workerPath, output);
// Parse and execute the emitted module, then compare every served asset to the
// original bytes. This also protects literal dollar replacement patterns in JS.
const emitted = await import(pathToFileURL(workerPath).href + '?build=' + crypto.createHash('sha256').update(output).digest('hex'));
const checkedWorker = emitted.createWorker({fetchImpl: () => {throw new Error('Build verification must not access the network');}});
for (const [name, asset] of Object.entries(assets)) {
  const response = await checkedWorker.fetch(new Request('https://build-check.invalid' + name));
  const bytes = Buffer.from(await response.arrayBuffer());
  if (response.status !== 200 || crypto.createHash('sha256').update(bytes).digest('hex') !== asset.hash) throw new Error('Emitted Worker asset mismatch: ' + name);
}
await fs.mkdir(path.join(root, 'dist/.openai'), {recursive: true});
await fs.copyFile(path.join(root, '.openai/hosting.json'), path.join(root, 'dist/.openai/hosting.json'));
const portable = await buildPortable({root, assets});
console.log(JSON.stringify({output: 'dist/server/index.js', asset_count: Object.keys(assets).length, verified_asset_count: Object.keys(assets).length, runtime_asset_bytes: Object.values(assets).reduce((n, a) => n + Buffer.from(a.body, 'base64').length, 0), worker_bytes: Buffer.byteLength(output), gzip_bytes: gzipSync(output).length, zip_source_bytes: zipSourceBytes, zip_unique_segment_bytes: Object.values(binaryParts).reduce((n, body) => n + Buffer.from(body, 'base64').length, 0), zip_segment_references: zipSegmentReferences, zip_unique_segments: Object.keys(binaryParts).length, source_archives_excluded: true, portable}));
