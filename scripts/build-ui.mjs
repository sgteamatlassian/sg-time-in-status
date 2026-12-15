// Builds the Custom UI report page (static/report) into static/report/build.
// Same setup as jsm-portal-jql-search: esbuild, one bundle, plain CSS.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const out = 'static/report/build';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('static/report/public', out, { recursive: true });
await build({
  entryPoints: ['static/report/src/index.tsx'],
  bundle: true,
  minify: true,
  jsx: 'automatic',
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  outfile: `${out}/main.js`,
  define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  logLevel: 'info',
});
