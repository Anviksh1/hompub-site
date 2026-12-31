import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the config holds no secrets, keeps logs off and leaves the placeholder the deploy fills in', () => {
  const config = read('wrangler.jsonc');
  assert.ok(!/"(SETUP_CODE|SESSION_KEY)"\s*:/.test(config));
  assert.match(config, /"observability": \{ "enabled": false \}/);
  assert.ok(config.includes('"00000000-0000-0000-0000-000000000000"'));
});

test('every page script and style is in the offline copy', () => {
  const sw = read('public/sw.js');
  for (const f of readdirSync(new URL('../public/', import.meta.url))) {
    if (/\.(js|css)$/.test(f) && f !== 'sw.js') assert.ok(sw.includes(`'/${f}'`), f);
  }
  for (const [, path] of sw.match(/SHELL = \[(.*?)\]/s)[1].matchAll(/'\/([^']+)'/g)) assert.ok(existsSync(new URL(`../public/${path}`, import.meta.url)), path);
});
