import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function scratchDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dicewars-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function runScript(name, args = [], expected = 0, options = {}) {
  const result = spawnSync(process.execPath, [`scripts/${name}.mjs`, ...args], {
    cwd: new URL('../../', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== expected) {
    throw new Error(
      `${name} exited ${result.status}, expected ${expected}\n${result.stderr}\n${result.stdout}`
    );
  }
  return result;
}
