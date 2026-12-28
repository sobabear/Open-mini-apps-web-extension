#!/usr/bin/env node
/**
 * Builds the Chrome Web Store upload ZIP for the current manifest version.
 * The archive holds only the runtime files, with manifest.json at the root.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const outDir = path.join(root, 'release');
const zipPath = path.join(outDir, `open-mini-apps-${manifest.version}.zip`);

fs.mkdirSync(outDir, { recursive: true });
fs.rmSync(zipPath, { force: true });

const files = ['manifest.json', 'src', 'icons', '_locales'];
execFileSync('zip', ['-r', '-X', '-q', zipPath, ...files, '-x', '*.DS_Store'], {
  cwd: root,
  stdio: 'inherit',
});

console.log(`Built ${path.relative(root, zipPath)} (version ${manifest.version})`);
console.log(execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' }));
