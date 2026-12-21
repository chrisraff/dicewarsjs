import { runScript } from './script.js';
export { scratchDir as behaviorDir } from './script.js';

// Commands reserve stdout for a JSON report, including exit 2 (a failed gate).
export function runBehavior(command, args, status = 0) {
  const script = command === 'turtle' ? 'turtle-probe' : `behavior-${command}`;
  const argv = typeof args === 'string' ? args.split(' ') : args;
  const { stdout, stderr } = runScript(script, [...argv, '--json'], status);
  return { stderr, report: status === 1 ? null : JSON.parse(stdout) };
}
