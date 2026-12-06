// Run with: node --import tsx tests/staff-browser/build.ts /tmp/staff-browser.html
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const target = process.argv[2];
if (!target) throw new Error('Pass an output HTML path');

const entry = fileURLToPath(new URL('./regressions.tsx', import.meta.url));
const result = await build({
  configFile: false,
  publicDir: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    write: false,
    lib: { entry, name: 'StaffBrowserRegressions', formats: ['iife'] },
  },
});

const files = (Array.isArray(result) ? result : [result]).flatMap(bundle => 'output' in bundle ? bundle.output : []);
const script = files.find(file => file.type === 'chunk');
const styles = files.find(file => file.type === 'asset' && file.fileName.endsWith('.css'));
if (script?.type !== 'chunk' || styles?.type !== 'asset') throw new Error('Staff harness did not bundle');
await writeFile(target, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>StaffHub regressions</title><style>${styles.source}</style></head><body>
<pre id="results" data-status="running"></pre><div id="staff"></div>
<script>
window.addEventListener('error', event => {
  const results = document.getElementById('results');
  results.dataset.status = 'failed';
  results.append('FAIL Uncaught browser error: ' + event.message);
});
window.addEventListener('unhandledrejection', event => {
  const results = document.getElementById('results');
  results.dataset.status = 'failed';
  results.append('FAIL Unhandled browser rejection: ' + event.reason);
});
</script>
<script>${script.code.replace(/<\/script/gi, '<\\/script')}</script>
</body></html>`);
