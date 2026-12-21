import registry from '../../community-bots/registry.json';
import { compileCustomBot } from './customBotCompiler.js';

// Bundle the curated function bodies as text. Only compile a bot when it gets a seat.
const sources = import.meta.glob('./**/*.js', {
  base: '../../community-bots',
  query: '?raw',
  import: 'default',
  eager: true,
});
const active = registry.filter(entry => entry.active !== false);
const compiled = new Map();

export function getCommunityBotList() {
  return active.map(({ id, name, author, description }) => ({ id, name, author, description }));
}

export function loadCommunityBot(id) {
  if (compiled.has(id)) return compiled.get(id);
  const entry = active.find(bot => bot.id === id);
  if (!entry) throw new Error(`Unknown community bot: ${id}`);
  const source = sources[`./${entry.file}`];
  if (source == null) throw new Error(`Source not found for community bot ${id} (${entry.file})`);
  const { fn } = compileCustomBot(source, entry.name);
  compiled.set(id, fn);
  return fn;
}
