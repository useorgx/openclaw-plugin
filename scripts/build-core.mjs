import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, rmdirSync, statSync, utimesSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyManifest } from './copy-manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = resolve(__dirname, '..');
const srcDir = resolve(rootDir, 'src');
const distDir = resolve(rootDir, 'dist');
const cacheDir = resolve(rootDir, 'node_modules', '.cache', 'tsc');
const tsBuildInfoFile = resolve(cacheDir, 'build.tsbuildinfo');
const tscBin = resolve(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');

const EMIT_SUFFIXES = ['.d.ts.map', '.js.map', '.d.ts', '.js'];

function collectSources(dir) {
  const bases = new Set();
  let newestMtimeMs = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        const mtimeMs = statSync(fullPath).mtimeMs;
        if (mtimeMs > newestMtimeMs) newestMtimeMs = mtimeMs;
        if (!entry.name.endsWith('.d.ts')) {
          const rel = relative(srcDir, fullPath).split(sep).join('/');
          bases.add(rel.slice(0, -3));
        }
      }
    }
  }
  for (const configPath of [
    resolve(rootDir, 'tsconfig.json'),
    resolve(rootDir, 'package.json'),
    resolve(rootDir, 'node_modules', '.package-lock.json'),
  ]) {
    if (existsSync(configPath)) {
      const mtimeMs = statSync(configPath).mtimeMs;
      if (mtimeMs > newestMtimeMs) newestMtimeMs = mtimeMs;
    }
  }
  return { bases, newestMtimeMs };
}

function pruneOrphanedDistFiles(dir, expectedBases, state) {
  let remaining = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    const rel = relative(distDir, fullPath).split(sep).join('/');
    if (rel === 'hooks' || rel === 'openclaw.plugin.json') {
      remaining += 1;
      continue;
    }
    if (entry.isDirectory()) {
      const childRemaining = pruneOrphanedDistFiles(fullPath, expectedBases, state);
      if (childRemaining === 0) {
        try {
          rmdirSync(fullPath);
        } catch {
          remaining += 1;
        }
      } else {
        remaining += 1;
      }
      continue;
    }
    let matchedSuffix = null;
    for (const suffix of EMIT_SUFFIXES) {
      if (rel.endsWith(suffix)) {
        matchedSuffix = suffix;
        break;
      }
    }
    if (matchedSuffix) {
      const base = rel.slice(0, -matchedSuffix.length);
      if (!expectedBases.has(base)) {
        rmSync(fullPath, { force: true });
        state.pruned += 1;
        continue;
      }
    }
    remaining += 1;
  }
  return remaining;
}

function hasAllExpectedOutputs(expectedBases) {
  if (!existsSync(distDir)) return false;
  for (const base of expectedBases) {
    if (!existsSync(join(distDir, `${base}.js`)) || !existsSync(join(distDir, `${base}.d.ts`))) {
      return false;
    }
  }
  return true;
}

const forceTsc = process.env.ORGX_FORCE_TSC === '1';
const { bases: expectedBases, newestMtimeMs } = collectSources(srcDir);
const allOutputsPresent = hasAllExpectedOutputs(expectedBases);
const pruneState = { pruned: 0 };

if (!allOutputsPresent) {
  rmSync(tsBuildInfoFile, { force: true });
} else {
  pruneOrphanedDistFiles(distDir, expectedBases, pruneState);
}

const buildInfoMtimeMs =
  allOutputsPresent && existsSync(tsBuildInfoFile) ? statSync(tsBuildInfoFile).mtimeMs : 0;
const canSkipTsc =
  !forceTsc &&
  allOutputsPresent &&
  pruneState.pruned === 0 &&
  buildInfoMtimeMs > 0 &&
  newestMtimeMs <= buildInfoMtimeMs;

if (!canSkipTsc) {
  mkdirSync(cacheDir, { recursive: true });
  const result = spawnSync(
    process.execPath,
    [tscBin, '--incremental', '--tsBuildInfoFile', tsBuildInfoFile],
    { cwd: rootDir, stdio: 'inherit' }
  );

  if (result.error) {
    console.error(`Failed to run tsc: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  if (existsSync(tsBuildInfoFile)) {
    const now = new Date();
    utimesSync(tsBuildInfoFile, now, now);
  }
}

copyManifest();
