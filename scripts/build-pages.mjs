import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const DIST = path.resolve(ROOT, 'dist');
const STATIC_FILES = ['index.html', 'styles.css', 'app.js', 'manifest.json', 'sw.js', '_headers', 'robots.txt'];

await fs.rm(DIST, { recursive: true, force: true });
await fs.mkdir(path.join(DIST, 'data'), { recursive: true });
await fs.mkdir(path.join(DIST, 'scripts'), { recursive: true });
for (const file of STATIC_FILES) await fs.copyFile(path.join(ROOT, file), path.join(DIST, file));
await fs.cp(path.join(ROOT, 'icons'), path.join(DIST, 'icons'), { recursive: true });
await fs.copyFile(path.join(ROOT, 'scripts/ipo-metrics.mjs'), path.join(DIST, 'scripts/ipo-metrics.mjs'));
await fs.copyFile(path.join(ROOT, 'data/ipos.json'), path.join(DIST, 'data/ipos.json'));
console.log('Built static Pages assets in dist/ (Pages Functions remain at repository root).');
