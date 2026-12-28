// Do the tests of the loan boxes find a mistake in the box or in the switch's side of it?
//   node scripts/mutants/loan-boxes.ts 2/3       puts the second third of the mistakes below into this checkout,
//                                                one at a time, and puts them out again
//   node scripts/mutants/loan-boxes.ts B09 S03   only these
// The switch knows the box by its hash, so a mistake in the box needs a new file and its hash: this needs stellar-cli.
// Prints one line per mistake, then the count.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const box = 'contracts/firebreak-box/src/lib.rs';
const file = 'contracts/firebreak-box/firebreak_box.wasm';
const lock = 'contracts/firebreak-switch/src/lib.rs';
const list = 'HARMLESS: [u32; 4] = [0, 1, 2, 5]';
const MISTAKES = [
  { id: 'B01', from: '    user.require_auth();\n', to: '', harm: 'Anybody can use the box.' },
  { id: 'B02', from: list, to: 'HARMLESS: [u32; 3] = [0, 1, 2]', harm: 'Nobody can repay a part without the door.' },
  { id: 'B03', from: list, to: 'HARMLESS: [u32; 5] = [0, 1, 2, 5, 3]', harm: 'Collateral leaves straight at the pool.' },
  { id: 'B04', from: list, to: 'HARMLESS: [u32; 5] = [0, 1, 2, 5, 4]', harm: 'The box borrows straight when Blend lifts the ice.' },
  { id: 'B05', from: list, to: 'HARMLESS: [u32; 5] = [0, 1, 2, 5, 6]', harm: 'The box takes over a debt without the door.' },
  { id: 'B06', from: list, to: 'HARMLESS: [u32; 3] = [1, 2, 5]', harm: 'A deposit by somebody in debt needs the door.' },
  { id: 'B07', from: list, to: 'HARMLESS: [u32; 3] = [0, 2, 5]', harm: 'A deposit is stuck behind the door.' },
  { id: 'B08', from: list, to: 'HARMLESS: [u32; 3] = [0, 1, 5]', harm: 'More collateral needs the door on ice.' },
  { id: 'B09', from: 'requests.iter().all(|r| HARMLESS', to: 'requests.iter().any(|r| HARMLESS', harm: 'One repaid coin opens the box.' },
  { id: 'B10', from: ' && !after.liabilities.is_empty()', to: '', harm: 'Nobody can leave without the door.' },
  { id: 'B11', from: '== CLOSED', to: '!= CLOSED', harm: 'The box is open while a door is in charge.' },
  { id: 'B12', from: '.min_collateral == CLOSED', to: '.min_collateral > i128::MIN', harm: 'The box stays shut after the lock is gone.' },
  { id: 'B13', from: 'Outcome::Refused(..) => Err(Error::Refused)', to: 'Outcome::Refused(..) => Ok(())', harm: 'Whoever uses the consent before the door keeps what they took.' },
  { id: 'B14', from: 'pool.submit(&me, &user, &user, &requests)', to: 'pool.submit(&me, &user, &me, &requests)', harm: 'What leaves the pool stays in the box for good.' },
  { id: 'B15', from: 'pool.claim(&me, &reserve_token_ids, &user)', to: 'pool.claim(&me, &reserve_token_ids, &me)', harm: 'Rewards stay in the box for good.' },
  { id: 'B16', from: '    s.extend_ttl(29 * DAY, 30 * DAY);\n', to: '', harm: 'A box in use expires.' },
  { id: 'B17', from: 'token.transfer(&me, &user, ', to: 'token.transfer(&me, &me, ', harm: 'What Blend pays into the box stays there for good.' },
  { id: 'S01', from: '            check(&e, &from, spender, &requests);\n', to: '', harm: 'The switch lends to anybody.' },
  { id: 'S02', from: 'if !after.liabilities.is_empty() {\n            check(', to: 'if true {\n            check(', harm: 'Nobody can leave through the door at a bad price.' },
  { id: 'S03', from: 'if !after.liabilities.is_empty() {\n            panic', to: 'if false {\n            panic', harm: 'A flash loan can be kept without a box.' },
  { id: 'S04', from: 'if !after.liabilities.is_empty() {\n            panic', to: 'if true {\n            panic', harm: 'No flash loan at all.' },
  { id: 'S05', from: '(own_box || only', to: '(true || only', harm: 'Any address borrows.' },
  { id: 'S06', from: '!get::<bool>(e, Key::Closed) && ', to: '', harm: 'Collateral leaves through the door at a refused price.' },
  { id: 'S07', from: 'let harmless = only(&[0, 1, 2, 5, 9]);', to: 'let harmless = only(&[0, 1, 2, 3, 5, 9]);', harm: 'Collateral counts as harmless.' },
  { id: 'S08', from: 'only(&[0, 1, 2, 3, 5, 9])))', to: 'only(&[0, 1, 2, 3, 4, 5, 9])))', harm: 'A loan counts as an old debt.' },
  { id: 'S09', from: 'only(&[0, 1, 2, 3, 5, 9])))', to: 'only(&[0, 1, 2, 3, 5, 6, 9])))', harm: 'Taking over a debt through the door needs no box.' },
  { id: 'S10', from: 'only(&[0, 1, 2, 3, 5, 9])))', to: 'only(&[0, 1, 2, 5, 9])))', harm: 'Old debtors get no collateral out at a good price.' },
  { id: 'S11', from: 'Switch::box_of(e.clone(), payer)', to: 'Switch::box_of(e.clone(), from.clone())', harm: 'No box is ever the right one.' },
  { id: 'S12', from: 'let own_box = *from == ', to: 'let own_box = *from != ', harm: 'Everybody but the box borrows.' },
  { id: 'S13', from: 'let args = (user, pool, e.current_contract_address());', to: 'let args = (e.current_contract_address(), pool, user);', harm: 'The box obeys the switch.' },
  { id: 'S14', from: 'requests.iter().all(|r| kinds', to: 'requests.iter().any(|r| kinds', harm: 'One harmless request covers for the rest.' },
  { id: 'S15', from: 'only(&[0, 1, 2, 3, 5, 9])))', to: 'only(&[0, 1, 2, 3, 5, 7, 9])))', harm: 'A bad debt bought through the door needs no box.' },
  { id: 'S16', from: 'let harmless = only(&[0, 1, 2, 5, 9]);', to: 'let harmless = only(&[0, 1, 2, 5, 7, 9]);', harm: 'A bad debt counts as harmless.' },
];

const args = process.argv.slice(2);
const [share, of] = (args.find((a) => a.includes('/')) ?? '1/1').split('/').map(Number);
const ids = args.filter((a) => /^[BS]\d+$/.test(a));
const mine = ids.length ? MISTAKES.filter((m) => ids.includes(m.id)) : MISTAKES.filter((_, i) => i % of === share - 1);
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const code = { B: read(box), S: read(lock) };
const built = readFileSync(file);
const side = (m: { id: string }) => m.id[0] as 'B' | 'S';
for (const m of MISTAKES) if (code[side(m)].split(m.from).length !== 2 || m.from === m.to) throw new Error(`${m.id} doesn't apply`);
if (args.includes('--check')) process.exit();

const run = (cmd: string, words: string[]) =>
  spawnSync(cmd, words, { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, PROPTEST_MAX_SHRINK_ITERS: '0' } });

/** The first test that fails, an empty text if all pass, or null if something doesn't build. */
function look(now: { B: string; S: string }): string | null {
  writeFileSync(box, now.B);
  const made = run('stellar', ['contract', 'build', '--locked', '--package', 'firebreak-box', '--out-dir', 'mutant']);
  if (made.status !== 0) {
    console.log(made.stderr.slice(-1_500));
    return null;
  }
  const bytes = readFileSync('mutant/firebreak_box.wasm');
  writeFileSync(file, bytes);
  const sha = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(lock, now.S.replace(/0x[0-9a-f]{64}/, `0x${sha}`));
  const test = ['test', '--locked', '-p', 'firebreak-switch', '-p', 'firebreak-door', '--features', 'boxes,worst-price', '--lib'];
  const compiled = run('cargo', [...test, '--no-run']);
  if (compiled.status !== 0) {
    console.log(compiled.stderr.slice(-1_500));
    return null;
  }
  const said = run('cargo', [...test, 'boxes']);
  if (said.status === 0) return '';
  return /^test test::(\S+).* \.\.\. FAILED$/m.exec(said.stdout)?.[1] ?? '(the test program crashes)';
}

// The unbroken code first, with a box built here: tests that always fail would find everything.
const clean = look(code);
if (clean !== '') throw new Error(`the unbroken code fails: ${clean}`);
const count = { FOUND: 0, MISSED: 0, 'NOT TESTED': 0 };
for (const m of mine) {
  const by = look({ ...code, [side(m)]: code[side(m)].replace(m.from, () => m.to) });
  const word = by === null ? 'NOT TESTED' : by ? 'FOUND' : 'MISSED';
  count[word]++;
  console.log(`${word} ${m.id}: ${m.harm}${by ? ` <- ${by}` : ''}`);
}
writeFileSync(box, code.B);
writeFileSync(lock, code.S);
writeFileSync(file, built);
console.log(`${mine.length} mistakes: ${count.FOUND} found, ${count.MISSED} missed, ${count['NOT TESTED']} not tested`);
if (count.MISSED || count['NOT TESTED']) process.exitCode = 1;
