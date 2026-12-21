#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { cliArgs, toTitleCase, colors, ROOT, cliError } from './lib/cli-args.mjs';

const templates = ['random', 'greedy', 'cautious', 'strategic'];
const args = cliArgs(['template'], { maxPaths: 1 });
const name = args.paths[0];
const template = args.template ?? 'random';

if (!name) cliError(`Usage: npm run new-bot -- <name> [--template ${templates.join('|')}]`);
if (!/^[a-z0-9-]+$/.test(name)) {
  cliError(`Invalid bot name: "${name}". Use only lowercase letters, numbers, and hyphens.`);
}
if (!templates.includes(template)) {
  cliError(`Unknown template: "${template}". Available: ${templates.join(', ')}`);
}

const botFile = id => path.join(ROOT, 'bots', `${id}-bot.js`);
const output = botFile(name);
const relPath = path.relative(process.cwd(), output);
try {
  const source = fs
    .readFileSync(botFile(template), 'utf8')
    .replace(
      /^\/\*\*\n \* .+ —[^\n]*/,
      `/**\n * ${toTitleCase(name)} Bot — based on ${template} template.`
    );
  fs.writeFileSync(output, source, { flag: 'wx' });
} catch (err) {
  cliError(err.code === 'EEXIST' ? `File already exists: ${relPath}` : err.message);
}

console.log(`${colors.green}Created${colors.reset} ${relPath}

Next steps:
  1. Edit ${relPath} to customize your strategy
  2. npm run validate-bot -- ${relPath}
  3. npm run benchmark-bot -- ${relPath}
  4. npm run arena`);
