import { defineConfig } from 'vitest/config';
import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  plugins: [
    {
      name: 'third-party-notices',
      apply: 'build',
      writeBundle({ dir }) {
        const licenses = join(dir, 'licenses');
        mkdirSync(licenses, { recursive: true });
        for (const [name, dependency] of [
          ['inter-tight', '@fontsource-variable/inter-tight'],
          ['jetbrains-mono', '@fontsource-variable/jetbrains-mono'],
          ['mediabunny', 'mediabunny'],
        ]) {
          copyFileSync(
            new URL(`./node_modules/${dependency}/LICENSE`, import.meta.url),
            join(licenses, `${name}.txt`)
          );
        }
        cpSync(
          new URL('./node_modules/mediabunny/src/', import.meta.url),
          join(licenses, 'mediabunny-src'),
          {
            recursive: true,
          }
        );
      },
    },
  ],
  server: {
    open: true,
  },
  preview: { open: false },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      input: ['index.html', 'render.html'].map((name) =>
        fileURLToPath(new URL(name, import.meta.url))
      ),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    maxWorkers: 1,
    fileParallelism: false,
  },
});
