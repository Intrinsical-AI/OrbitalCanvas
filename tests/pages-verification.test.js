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
    const result = respond(request.url, file?.[2], request.headers);
    if (result) response.writeHead(result[0]).end(result[1]);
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

it('revalidates every build file at its published URL', async () => {
  await serve((_url, body, headers) =>
    headers['cache-control'] === 'no-cache' ? (body ? [200, body] : [404, 'missing']) : [200, 'old']
  );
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

it('keeps the last known failure when a retry expires before reaching that file', async () => {
  for (let i = 0; i < 8; i++)
    await writeFile(join(artifact, 'assets', `asset-${i}.js`), 'export {}');
  await writeFile(join(artifact, 'z.txt'), 'published');
  let stalled = false;
  await serve((url, body) => {
    if (url.endsWith('/z.txt')) {
      stalled = true;
      return [404, 'missing'];
    }
    if (stalled && url.endsWith('/asset-0.js')) return null;
    return [200, body ?? 'export {}'];
  });
  await expect(verifyPages(artifact, origin, { timeoutMs: 1000, retryMs: 20 })).rejects.toThrow(
    'z.txt (HTTP 404)'
  );
});
