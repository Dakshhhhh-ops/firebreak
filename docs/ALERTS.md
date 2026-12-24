# Alerts for people who lend in Fixed v2.1

You can be warned when a price this pool uses looks wrong. You need nobody's permission, no wallet and no money. **Example, not endorsed by the pool's owners.**

**What it does not do:** it warns you. It moves no money and stops nothing. The pool is not connected to Firebreak and works as before.

**It only works while it runs.** If your computer sleeps or the program stops, no alert comes, and you get no message about that until it runs again. Silence does not mean that all is well.

## Set it up

You need git, Rust, and a Discord server or a Telegram account. The first build takes a few minutes, the rest about five.

**1. Get the program**

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak
cd firebreak
cargo build --locked --release -p firebreak-watcher
```

**2. Make an address for the alerts.** One is enough. More work too. All are free.

| | How to get it | Set |
|---|---|---|
| Discord | In your own server: Server settings, Integrations, Webhooks, New webhook, Copy webhook URL | `FIREBREAK_ALERT_DISCORD` |
| Telegram | Write `/newbot` to @BotFather and keep the token. Write any message to your new bot. Open `https://api.telegram.org/bot<token>/getUpdates` and read the number under `chat`, `id` | `FIREBREAK_ALERT_TELEGRAM_TOKEN` and `FIREBREAK_ALERT_TELEGRAM_CHAT` |
| Your own program | Any URL that takes a JSON `POST` | `FIREBREAK_ALERT_WEBHOOK` |

These are secrets: whoever has one can write to you. Typed in like this, they stay out of your shell history:

```sh
read -rs FIREBREAK_ALERT_DISCORD && export FIREBREAK_ALERT_DISCORD   # bash, zsh
```
```powershell
$env:FIREBREAK_ALERT_DISCORD = Read-Host                             # PowerShell
```

The program reads them only from there. It never prints them or writes them down.

**3. Send yourself a test**

```sh
cargo run --locked --release -p firebreak-watcher -- shadow-pool --test-alert
```

A message that starts with "TEST, nothing happened" should arrive. If not, the program says which address failed.

**4. Start it, and leave it running**

```sh
cargo run --locked --release -p firebreak-watcher -- shadow-pool --out my-watch.jsonl
```

The first start also fetches the last 7 days, which causes no alerts unless something is still wrong now. Ctrl+C stops it. It goes on from where it was when you start it again.

## What you get

| Alert | When | Ends |
|---|---|---|
| Would-be stop | The example policy would have stopped new borrowing | The price is normal again by the policy's rule. After 7 days we stop counting. If it began and ended before we could tell you, you get one message that says both |
| Could not judge | A price could not be judged for 30 minutes. A wrong one would go unnoticed | Three good rounds, about 10 minutes |
| The pool's oracle refuses | The pool's own oracle gives no price | The same |
| The pool's oracle differs | The pool's price is more than 0.1% from the feed behind it, or older | The same |
| Not watching | No new price round for 30 minutes. The message says if we can't reach the network, or if the pool now reads another feed | A new round arrives |
| Gap in our watching | Rounds are missing, or the program was off for 30 minutes or more | One message |
| The pool's status | The pool itself went, for example, from active to frozen | One message for each change |

- Each problem is one message for each asset, and one more without sound when it is over.
- Each says what happened in one sentence, then the numbers and the ledger, then what it does not do.
- If a service is down, the message is tried again for 24 hours and marked as late. In rare cases one arrives twice.
- `--blind-minutes` and `--drift-bps` change the 30 minutes and the 0.1%.

An example, made from invented prices:

```text
The XLM price that Fixed v2.1 uses is suddenly 100.00% away from its recent normal: our example policy would have stopped new borrowing.
Price $0.20000, median of the rounds before $0.10000, second price feed $0.10000. Ledger 66000720, 2026-12-23 05:30:25 UTC.
This only warns you. It moves no money and stops nothing: the pool is not connected to Firebreak and works as before. It does not come from the pool's owners.
```

## What to know before you rely on it

- **A would-be stop can be a false alarm, and a wrong price can go unnoticed.** What the policy caught and missed on past data is in [eval/fixed-v2.1-example.md](../eval/fixed-v2.1-example.md).
- **It is not fast enough to outrun an attacker.** The feed has a round every 5 minutes, and the program looks every 20 seconds.
- **The pool's own price is read once per round**, a few seconds after it. A refusal between two rounds is not seen.
- **On a schedule** instead of always on: add `--once`, and set `--blind-minutes` higher than the time between two runs. Otherwise each run reports a gap.

## For programs

`FIREBREAK_ALERT_WEBHOOK` gets one JSON object for each message: `id`, `kind`, `event` (`start`, `end` or `info`), `quiet`, `test`, `pool`, `reserve`, `ledger`, `raised_at` (Unix seconds), `facts` (the recorded numbers), `text`, `does_not`. A `would_be_stop` with `info` began and ended before we could tell you. The kinds are `would_be_stop`, `could_not_judge`, `oracle_refuses`, `oracle_differs`, `not_watching`, `watching_gap`, `pool_status` and `test`. Answer with a 2xx status within 10 seconds. Redirects are not followed.

What was raised and delivered is in `my-watch.alerts.jsonl`, next to the log. Your secrets are not in it.
