// node --test scripts/planted-bugs/count.test.ts
// The count is taken over to later code only if nothing but comments and the default build has changed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { known, leftOut, manifest, onlyComments, split, survivors } from './count.ts';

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

test('a build without a feature leaves out all of a function that only that feature has', () => {
  const src = 'fn a() {}\n#[cfg(feature = "x")]\nfn b(\n    e: u32,\n) -> Result<(), Why> {\n    Ok(())\n}\nfn c() {}\n';
  assert.deepEqual([...leftOut(src, [])], [2, 3, 4, 5, 6, 7]); // the comma in `Result<(), Why>` once ended it at line 5
  assert.deepEqual([...leftOut(src, ['x'])], []);
});

test('the gate passes known survivors, code that the build leaves out and proof runs, and nothing else', () => {
  const run = (target: string, mistake: string) => `${JSON.stringify({ target })}\n${JSON.stringify({ mistake, fate: 'missed' })}`;
  const strict = 'contracts/firebreak-door/src/lib.rs:557:5: replace all_refs_agree -> Result<(), Why> with Ok(())';
  const list = known(readFileSync(new URL('../../eval/planted-bugs/known-survivors.txt', import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
  assert.deepEqual(survivors(run('door-worst-price', strict), list), [`door-worst-price ${strict}`]);
  assert.deepEqual(survivors(run('door', strict), list), []); // not in the build without worst-price
  assert.deepEqual(survivors(run('same-door-worst-price', strict), list), []);
  assert.deepEqual(survivors(run('door-worst-price', 'contracts/firebreak-door/src/lib.rs:624:28: replace > with >= in covered'), list), []);
  assert.deepEqual(split(strict), ['contracts/firebreak-door/src/lib.rs:557', 'all_refs_agree', 'replace all_refs_agree -> Result<(), Why> with Ok(())']);
});
