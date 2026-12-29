// node --test scripts/planted-bugs/count.test.ts
// The count is taken over to later code only if nothing but comments and the default build has changed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { manifest, onlyComments } from './count.ts';

const at = (path: string) => readFileSync(new URL(`../../contracts/firebreak-door/${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('another comment is allowed, any other change of the lock is not', () => {
  const lock = at('src/lib.rs');
  const change = (from: string, to: string) => { assert.ok(lock.includes(from), from); return onlyComments(lock, lock.replace(from, to)); };
  assert.equal(change('//! ', '//! Other words. '), true);
  assert.equal(change('if net > 0 {', 'if net >= 0 {'), false);
  assert.equal(change('//! ', '//! \n//! '), false); // every line moves, and with it the names of the mistakes
  assert.equal(change('        sum = sum.add(', '        // sum = sum.add('), false);
});

test('only the default build may change in Cargo.toml', () => {
  const toml = at('Cargo.toml');
  const change = (from: string | RegExp, to: string) => { const after = toml.replace(from, to); assert.notEqual(after, toml); return manifest(toml, after).allowed; };
  assert.equal(change(/^default = .*\n/m, ''), true);
  assert.equal(change(/^soroban-sdk = .*$/m, 'soroban-sdk = "1"'), false);
  assert.equal(change(/^proptest = .*\n/m, ''), false);
});
