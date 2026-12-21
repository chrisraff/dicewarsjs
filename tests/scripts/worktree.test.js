import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scratchDir } from '../helpers/script.js';

const main = scratchDir();
const work = join(main, 'work tree');

it('only links a matching install and leaves existing dependencies alone', () => {
  const env = { PATH: process.env.PATH, HOME: main };
  execFileSync('git', ['init', '-q'], { cwd: main, env });
  mkdirSync(work);
  const run = () =>
    execFileSync('bash', [resolve('.claude/hooks/link-node-modules.sh')], {
      cwd: work,
      env: { ...env, GIT_DIR: join(main, '.git'), GIT_WORK_TREE: work },
    });
  const deps = join(work, 'node_modules');
  const shared = join(main, 'node_modules');
  mkdirSync(shared);
  writeFileSync(join(main, 'package-lock.json'), 'v1');
  writeFileSync(join(work, 'package-lock.json'), 'v2');
  run();
  expect(existsSync(deps)).toBe(false);
  writeFileSync(join(work, 'package-lock.json'), 'v1');
  run();
  expect(realpathSync(deps)).toBe(realpathSync(shared));
  writeFileSync(join(work, 'package-lock.json'), 'v2');
  expect(run().toString()).toContain('unlink node_modules');
  expect(realpathSync(deps)).toBe(realpathSync(shared));
});
