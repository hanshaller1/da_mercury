// Builds a self-contained copy of the app into dist/ for hosting in a
// sandboxed page (e.g. a claude.ai artifact):
//   dist/index.html                    page content with inlined CSS
//   dist/app.js                        all UI modules bundled into one file
//   dist/worklet/reverb-processor.js   the DSP engine bundled into one file
// Usage: node tools/build-artifact.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundle, ROOT } from './bundle.mjs';
const DIST = resolve(ROOT, 'dist');

mkdirSync(resolve(DIST, 'worklet'), { recursive: true });
writeFileSync(resolve(DIST, 'worklet/reverb-processor.js'), bundle(resolve(ROOT, 'js/worklet/reverb-processor.js'), 'tools/build-artifact.mjs'));
writeFileSync(resolve(DIST, 'app.js'), bundle(resolve(ROOT, 'js/main.js'), 'tools/build-artifact.mjs'));

// page: strip document skeleton, inline the stylesheet, point to the bundle
let html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
const css = readFileSync(resolve(ROOT, 'css/style.css'), 'utf8');
const head = html.match(/<head>([\s\S]*?)<\/head>/)[1];
const body = html.match(/<body>([\s\S]*?)<\/body>/)[1];
const title = head.match(/<title>[\s\S]*?<\/title>/)[0];
const fonts = [...head.matchAll(/<link[^>]+fonts\.googleapis\.com\/css2[^>]*>/g)].map((m) => m[0]).join('\n');
const page = [
  title,
  '<meta name="dam-embed" content="1">',
  fonts,
  `<style>\n${css}\n</style>`,
  body.replace('<script type="module" src="js/main.js"></script>', '<script type="module" src="app.js"></script>').trim(),
].join('\n');
writeFileSync(resolve(DIST, 'index.html'), page + '\n');
console.log('dist/ written');
