// More mistakes for the worst-price rule, by the reviewer. Do the builder's own tests notice them? The reviewer's
// tests are left out, and so is one test that fails on the unbroken code of this commit.
//   node scripts/mutants/worst-price-review.ts 1/2
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'contracts/firebreak-door/src/lib.rs';
const any = 'if (0..reserves.len()).any(|i| counted';
const MISTAKES = [
  { id: 'R01', from: 'let mut net = has * r.data.b_rate / RATE *', to: 'let mut net = mul_div_up(has, r.data.b_rate, RATE) *', harm: 'Collateral is rounded for the borrower.' },
  { id: 'R02', from: 'let tokens = mul_div_up(owes, r.data.d_rate, RATE);', to: 'let tokens = owes * r.data.d_rate / RATE;', harm: 'Debt is rounded for the borrower.' },
  { id: 'R03', from: 'mul_div_up(tokens, FACTOR, r.config.l_factor as i128)', to: 'mul_div_up(tokens, r.config.l_factor as i128, FACTOR)', harm: 'The factor of the debt works the wrong way round.' },
  { id: 'R04', from: 'price_range(e, &c.address, &asset).ok_or(Why::CannotJudge)?', to: 'price_range(e, &c.address, &asset).unwrap_or((100_000_000_000_000, 100_000_000_000_000))', harm: 'Rounds that cannot be read count as one dollar.' },
  { id: 'R05', from: 'sum >= I256::from_i32(e, 0)', to: 'sum >= I256::from_i128(e, -10i128.pow(35))', harm: 'Ten cents may be missing.' },
  { id: 'R06', from: 'RoundsClient::new(e, &policy.feed)', to: 'RoundsClient::new(e, &pool_client(e).get_config().oracle)', harm: 'The rounds come from the pool\'s own source, not from the judged feed.' },
  { id: 'R07', from: any, to: any.replace('if ', 'if loan.is_none() && '), harm: 'Flash loans are not checked.' },
  { id: 'R08', from: any, to: any.replace('if ', 'if !has(&[FILL_BAD_DEBT]) && '), harm: 'Bad debt bought from the insurance fund is not checked.' },
];

const [share, of] = (process.argv[2] ?? '1/1').split('/').map(Number);
const code = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
for (const m of MISTAKES) if (code.split(m.from).length !== 2) throw new Error(`${m.id} doesn't apply`);
if (process.argv.includes('--check')) process.exit();
const skip = ['--', '--skip', 'review', '--skip', 'leaving_out_rounds'];

function look(only: string[]): string | null {
  const test = ['test', '--locked', '-p', 'firebreak-door', '--features', 'worst-price', '--lib'];
  const built = spawnSync('cargo', [...test, '--no-run'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (built.status !== 0) {
    console.log(built.stderr.slice(-1_500));
    return null;
  }
  const run = spawnSync('cargo', [...test, ...only, ...skip], { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, PROPTEST_MAX_SHRINK_ITERS: '0' } });
  if (run.status === 0) return '';
  return /^test test::(\S+).* \.\.\. FAILED$/m.exec(run.stdout)?.[1] ?? '(the test program crashes)';
}

const clean = look([]);
if (clean !== '') throw new Error(`the unbroken code fails: ${clean}`);
for (const m of MISTAKES.filter((_, i) => i % of === share - 1)) {
  writeFileSync(file, code.replace(m.from, () => m.to));
  const by = look(['worst']) || look([]);
  writeFileSync(file, code);
  console.log(`${by === null ? 'NOT TESTED' : by ? 'FOUND' : 'MISSED'} ${m.id}: ${m.harm}${by ? ` <- ${by}` : ''}`);
}
