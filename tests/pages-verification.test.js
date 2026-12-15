import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { verifyPages } from '../scripts/verify-pages.js';

const files = [
  ['/OrbitalCanvas/', 'index.html', '<!DOCTYPE html>'],
  ['/OrbitalCanvas/social.png', 'social.png', Buffer.of(137, 80, 78, 71)],
  ['/OrbitalCanvas/assets/worker-1.js', 'assets/worker-1.js', 'self.onmessage = () => {}'],
  ['/OrbitalCanvas/assets/a%23%20b.css', 'assets/a# b.css', 'body {color: black}'],
  ['/OrbitalCanvas/licenses/notice.txt', 'licenses/notice.txt', 'License notice'],
];
let artifact, server, origin;

async function serve(respond) {
  server = createServer((request, response) => {
    const file = files.find(([url]) => url === request.url);
    const [status, body] = respond(request.url, file?.[2]);
    response.writeHead(status).end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}/OrbitalCanvas`;
}

beforeEach(async () => {
  artifact = await mkdtemp(join(tmpdir(), 'orbital-pages-'));
  await mkdir(join(artifact, 'assets'));
  await mkdir(join(artifact, 'licenses'));
  await Promise.all(files.map(([, path, body]) => writeFile(join(artifact, path), body)));
});

afterEach(async () => {
  if (server) {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    server = null;
  }
  if (artifact) await rm(artifact, { recursive: true, force: true });
});

it('verifies every build file under the Pages subpath', async () => {
  await serve((_url, body) => (body ? [200, body] : [404, 'missing']));
  await expect(verifyPages(artifact, origin)).resolves.toBe(files.length);
});

it('retries while Pages returns old HTML and missing assets', async () => {
  const attempts = new Map();
  await serve((url, body) => {
    const count = (attempts.get(url) ?? 0) + 1;
    attempts.set(url, count);
    if (count === 1) return url.endsWith('/') ? [200, 'old'] : [404, 'missing'];
    return [200, body];
  });
  await expect(verifyPages(artifact, origin, { timeoutMs: 3000, retryMs: 15 })).resolves.toBe(
    files.length
  );
  expect([...attempts.values()]).toEqual(Array(files.length).fill(2));
});

it('reports missing assets and a different index after the retry window', async () => {
  await serve((url) => (url.endsWith('/') ? [200, 'old'] : [404, 'missing']));
  await expect(verifyPages(artifact, origin, { timeoutMs: 500, retryMs: 100 })).rejects.toThrow(
    /worker-1\.js \(HTTP 404\)[\s\S]*index\.html \(SHA-256 mismatch\)/
  );
});
