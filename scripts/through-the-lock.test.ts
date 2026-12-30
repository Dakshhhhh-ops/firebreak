// docs/INTEGRATE.md quotes examples/through-the-lock.ts whole, and scripts/through-the-lock.ts runs that file on testnet, so the two can't drift.
//   node --test scripts/through-the-lock.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const ROOT = join(import.meta.dirname, '..');
export const snippetInDoc = () => readFileSync(join(ROOT, 'docs/INTEGRATE.md'), 'utf8').replace(/\r\n/g, '\n')
  .includes('```ts\n' + readFileSync(join(ROOT, 'examples/through-the-lock.ts'), 'utf8').replace(/\r\n/g, '\n') + '```\n');

test("docs/INTEGRATE.md quotes examples/through-the-lock.ts as it is", () => assert.equal(snippetInDoc(), true));
