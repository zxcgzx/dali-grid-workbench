import http from 'node:http';
import { Readable } from 'node:stream';
import { stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

// The Sites preview daemon launches this process and supplies its port.
const port = Number(process.env.PORT || 3000);
const artifact = path.resolve('dist/server/index.js');
let loadedVersion = 0;
let worker;

async function currentWorker() {
  const { mtimeMs } = await stat(artifact);
  if (!worker || mtimeMs !== loadedVersion) {
    worker = (await import(pathToFileURL(artifact).href + '?v=' + mtimeMs)).default;
    loadedVersion = mtimeMs;
  }
  return worker;
}

const server = http.createServer(async (incoming, outgoing) => {
  const abort = new AbortController();
  incoming.once('aborted', () => abort.abort());
  outgoing.once('close', () => { if (!outgoing.writableEnded) abort.abort(); });
  try {
    const origin = 'http://' + (incoming.headers.host || 'localhost:' + port);
    const options = { method: incoming.method, headers: incoming.headers, signal: abort.signal };
    if (!['GET', 'HEAD'].includes(incoming.method)) {
      options.body = Readable.toWeb(incoming);
      options.duplex = 'half';
    }
    const request = new Request(new URL(incoming.url, origin), options);
    const response = await (await currentWorker()).fetch(request, {}, { waitUntil: promise => promise.catch(() => {}) });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch (error) {
    if (abort.signal.aborted) return;
    if (!outgoing.headersSent) outgoing.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    outgoing.end('Preview unavailable: build the Site first. ' + error.message);
  }
});
server.listen(port, '0.0.0.0', () => console.log('V1.0 preview listening on ' + port));
