import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function writeIfChanged(targetPath, nextContent, mode) {
  let changed = true;
  if (existsSync(targetPath)) {
    try {
      if (readFileSync(targetPath, 'utf8') === nextContent) {
        changed = false;
      }
    } catch {
      changed = true;
    }
  }
  if (changed) {
    writeFileSync(targetPath, nextContent, 'utf8');
  }
  if (typeof mode === 'number') {
    try {
      if ((statSync(targetPath).mode & 0o777) !== mode) {
        chmodSync(targetPath, mode);
      }
    } catch {
      chmodSync(targetPath, mode);
    }
  }
}

export function copyManifest() {
  const rootDir = resolve(__dirname, '..');
  const source = resolve(rootDir, 'openclaw.plugin.json');
  const distDir = resolve(rootDir, 'dist');
  const target = resolve(distDir, 'openclaw.plugin.json');

  if (!existsSync(source)) {
    console.error('Missing openclaw.plugin.json in project root.');
    process.exit(1);
  }

  if (!existsSync(distDir)) {
    mkdirSync(distDir, { recursive: true });
  }

  const raw = readFileSync(source, 'utf8');
  const manifest = JSON.parse(raw);

  // The dist manifest should point to files relative to dist/ (not dist/dist).
  manifest.entry = './index.js';

  // Skills live at package root (../skills relative to dist/).
  if (Array.isArray(manifest.skills)) {
    manifest.skills = manifest.skills.map((s) => `../${s}`);
  }

  writeIfChanged(target, `${JSON.stringify(manifest, null, 2)}\n`);

  // Bundle local runtime hook scripts into dist/ so the plugin can install hooks on user machines.
  const hookTargetDir = resolve(distDir, 'hooks');

  for (const hookName of [
    'post-reporting-event.mjs',
    'orgx-work-graph-reconcile.mjs',
  ]) {
    const hookSource = resolve(rootDir, 'templates', 'hooks', 'scripts', hookName);
    const hookTarget = resolve(hookTargetDir, hookName);
    if (existsSync(hookSource)) {
      if (!existsSync(hookTargetDir)) {
        mkdirSync(hookTargetDir, { recursive: true });
      }
      const hookRaw = readFileSync(hookSource, 'utf8');
      writeIfChanged(hookTarget, hookRaw, 0o755);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  copyManifest();
}
