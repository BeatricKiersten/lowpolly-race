import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], {
  cwd: root,
  stdio: 'inherit'
});
const wasm = readFileSync(path.join(root, 'target/wasm32-unknown-unknown/release/lowpoly_race_sim.wasm'));
writeFileSync(path.join(root, 'public/lowpoly_race.wasm'), wasm);
writeFileSync(path.join(root, 'public/lowpoly_race.wasm.base64'), wasm.toString('base64'));
