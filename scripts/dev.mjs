// Starts the API and all three apps together, with prefixed output. Ctrl+C stops everything.
import { spawn } from 'node:child_process';

const procs = [
  ['api     ', 'dev:server', '\x1b[35m'],
  ['customer', 'dev:customer', '\x1b[36m'],
  ['driver  ', 'dev:driver', '\x1b[33m'],
  ['admin   ', 'dev:admin', '\x1b[32m'],
];

const children = procs.map(([name, script, color]) => {
  const child = spawn(`npm run ${script}`, { shell: true, env: { ...process.env, FORCE_COLOR: '1' } });
  const prefix = `${color}${name}\x1b[0m │ `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) out.write(prefix + line + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => process.stdout.write(`${prefix}exited (${code})\n`));
  return child;
});

console.log(`
  Customer app  http://localhost:5173
  Driver app    http://localhost:5174
  Ops dashboard http://localhost:5175
`);

const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
