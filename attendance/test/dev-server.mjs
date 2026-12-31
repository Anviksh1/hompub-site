// Starts a throwaway copy of the app (own port, empty database) for the API and screen tests.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const wrangler = join(cwd, 'node_modules/wrangler/bin/wrangler.js');
export const SETUP_CODE = 'test setup code 1';

export async function startServer(port) {
  const state = mkdtempSync(join(tmpdir(), 'attendance-test-'));
  const envFile = join(state, 'test.vars');
  writeFileSync(envFile, `SETUP_CODE="${SETUP_CODE}"\nSESSION_KEY="test-session-key-0123456789abcdef"\n`);
  const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
  execFileSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], { cwd, env, stdio: 'pipe' });
  const child = spawn(process.execPath, [wrangler, 'dev', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', state, '--env-file', envFile], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const base = `http://localhost:${port}`;
  const stop = async () => {
    const gone = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM');
    await gone;
    rmSync(state, { recursive: true, force: true, maxRetries: 5 });
  };
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`wrangler dev stopped:\n${log}`);
    try { if ((await fetch(`${base}/api/bootstrap`)).status === 401) return { base, stop }; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 500));
  }
  await stop();
  throw new Error(`wrangler dev did not start:\n${log}`);
}
