import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const CONCURRENCY = 8;

async function manifest(directory) {
  const root = resolve(directory);
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
  if (!files.includes('index.html')) throw new Error('Production artifact has no index.html.');
  return Promise.all(
    files.map(async (name) => {
      const path = name === 'index.html' ? '' : name.split('/').map(encodeURIComponent).join('/');
      return { name, path, sha: digest(await readFile(join(root, name))) };
    })
  );
}

async function compare(base, { name, path, sha }, deadline) {
  try {
    const response = await fetch(new URL(path, base), {
      headers: { 'cache-control': 'no-cache' },
      redirect: 'error',
      signal: AbortSignal.any([deadline, AbortSignal.timeout(10000)]),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return `${name} (HTTP ${response.status})`;
    }
    if (digest(Buffer.from(await response.arrayBuffer())) !== sha)
      return `${name} (SHA-256 mismatch)`;
    return null;
  } catch (error) {
    return `${name} (${error.cause?.message || error.message})`;
  }
}

export async function verifyPages(
  directory,
  address,
  { timeoutMs = 300000, retryMs = 10000 } = {}
) {
  const base = new URL(address);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback))
    throw new Error('Use HTTPS for the published Pages URL.');
  if (!base.pathname.endsWith('/')) base.pathname += '/';

  const files = await manifest(directory);
  const deadline = AbortSignal.timeout(timeoutMs);
  const problems = new Map();
  while (!deadline.aborted) {
    for (let i = 0; i < files.length && !deadline.aborted; i += CONCURRENCY) {
      const batch = files.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map((file) => compare(base, file, deadline)));
      results.forEach((problem, index) => {
        const { name } = batch[index];
        if (problem) problems.set(name, problem);
        else problems.delete(name);
      });
    }
    if (!deadline.aborted && problems.size === 0) return files.length;
    if (deadline.aborted) break;
    await delay(retryMs, undefined, { signal: deadline }).catch((error) => {
      if (error.name !== 'AbortError') throw error;
    });
  }
  throw new Error(
    ['Timed out verifying the deployed Pages artifact.', ...problems.values()].join('\n')
  );
}

if (import.meta.main) {
  const [directory, address] = process.argv.slice(2);
  try {
    if (!directory || !address)
      throw new Error('Usage: node scripts/verify-pages.js <build-directory> <site-url>');
    const count = await verifyPages(directory, address);
    console.log(`Verified ${count} files against the production artifact by SHA-256.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
