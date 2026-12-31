import test from 'node:test';
import assert from 'node:assert/strict';
import { SESSION, checkPin, checkSetupCode, hashPin, ipGroup, nameKey, originOk, pinProblem, readSession, signSession } from '../src/auth.ts';

test('PIN rules', () => {
  for (const p of ['111111', '123456', '987654', '890123', '12345', '12345a', 123456, undefined]) assert.ok(pinProblem(p), String(p));
  for (const p of ['482913', '135790', '112233']) assert.equal(pinProblem(p), null, p);
});

test('PINs and the setup code match only themselves, under the same key', async () => {
  const { salt, hash } = await hashPin('key', '482913');
  assert.equal(await checkPin('key', salt, hash, '482913'), true);
  assert.equal(await checkPin('key', salt, hash, '482914'), false);
  assert.equal(await checkPin('other', salt, hash, '482913'), false);
  assert.equal(await checkSetupCode('key', 'a long setup code', 'a long setup code'), true);
  assert.equal(await checkSetupCode('key', 'a long setup code', 'a long setup cod'), false);
});

test('sessions: forged, expired and too old are refused', async () => {
  const s = { t: 'teacher', pv: 1, iat: 1000, exp: 5000 };
  const v = await signSession('key', s);
  assert.deepEqual(await readSession('key', v, 2000), s);
  assert.equal(await readSession('key', v, 5000), null);
  assert.equal(await readSession('other', v, 2000), null);
  const [, mac] = v.split('.');
  assert.equal(await readSession('key', `${btoa(JSON.stringify({ ...s, t: 'admin' })).replace(/=+$/, '')}.${mac}`, 2000), null);
  for (const junk of [null, '', '.', 'a.b', 'a.b.c', '!.!']) assert.equal(await readSession('key', junk, 2000), null);
  const old = await signSession('key', { ...s, exp: SESSION.maxMs * 2 });
  assert.equal(await readSession('key', old, SESSION.maxMs + 2000), null);
});

test('names, origins and networks', () => {
  assert.equal(nameKey('Dr. Asha  Rao '), nameKey('asha rao'));
  assert.notEqual(nameKey('Drishti'), nameKey('ishti'));
  assert.equal(originOk('PUT', null, null, 'https://a'), false);
  assert.equal(originOk('PUT', 'https://b', null, 'https://a'), false);
  assert.equal(originOk('PUT', 'https://a', 'same-origin', 'https://a'), true);
  assert.equal(originOk('GET', null, 'cross-site', 'https://a'), false);
  assert.equal(ipGroup('2001:db8:1:2:3:4:5:6'), ipGroup('2001:db8:1:2::9'));
  assert.equal(ipGroup('203.0.113.7'), '203.0.113.7');
});
