// npm run build  — bundles src/ into one self-contained app/index.html (no server or internet needed).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const out = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', write: false, target: 'es2020', legalComments: 'none' });
const js = out.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const html = readFileSync('src/index.template.html', 'utf8').replace('/*__BUNDLE__*/', () => js);
mkdirSync('app', { recursive: true });
writeFileSync('app/index.html', html);
console.log('app/index.html', (html.length / 1e6).toFixed(2), 'MB');
