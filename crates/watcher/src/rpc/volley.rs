//! One trigger from each of several accounts, all in the first ledger after the price.
//!
//! Transactions that touch the same pool run in the order of
//! `sha256(signed envelope) XOR sha256(transaction set)`. The bid doesn't count, and nobody
//! knows the set in advance, so against one attack a single trigger comes first half the
//! time. More triggers come first more often. See docs/RACE.md.

use super::*;

/// How long an account without funds is left out before it is looked up again.
const LOOK_AGAIN: Duration = Duration::from_secs(60);

pub struct Volley {
    keys: Vec<SigningKey>,
    /// The keys that can send, as places in `keys`, and their next sequence numbers. Read before
    /// they are needed, and empty after they were used.
    ready: Vec<(usize, i64)>,
    read_at: Instant,
    /// The other keys, already reported.
    unfunded: Vec<usize>,
}

pub struct Shot {
    /// The ledger whose state said that a trigger is due.
    pub ledger: u32,
    pub copies: Vec<Result<Sent, String>>,
    /// Milliseconds to simulate, to sign, and until the last copy was accepted.
    pub ms: [u64; 3],
}

impl Shot {
    /// The copy that did it, or else one that at least landed. At most one opens the
    /// incident; the others fail with AlreadyOpen.
    pub fn hit(&self) -> Option<&Sent> {
        let landed = || self.copies.iter().flatten();
        landed()
            .find(|s| s.status == "SUCCESS")
            .or_else(|| landed().next())
    }

    pub fn describe(&self, line: &mut Value) {
        let copy = |c: &Result<Sent, String>| match c {
            Ok(s) => json!({"tx": s.tx, "status": s.status, "included_ledger": s.ledger}),
            Err(e) => json!({"not_included": e}),
        };
        line["copies"] = self.copies.iter().map(copy).collect();
        line["ms"] = json!({"simulated": self.ms[0], "signed": self.ms[1], "accepted": self.ms[2]});
    }
}

impl Volley {
    /// Seeds separated by commas. Each account sends one trigger.
    pub fn new(seeds: &str) -> Result<Self> {
        let keys = seeds.split(',').map(|s| secret_key(s.trim()));
        let keys = keys.collect::<Result<Vec<_>>>()?;
        for (i, key) in keys.iter().enumerate() {
            // Two transactions with one sequence number: only one of them can ever get in.
            if let Some(same) = keys[..i].iter().position(|k| k == key) {
                bail!(
                    "secret keys {} and {} are the same. Each trigger needs its own account",
                    same + 1,
                    i + 1
                );
            }
        }
        Ok(Volley {
            keys,
            ready: vec![],
            read_at: Instant::now(),
            unfunded: vec![],
        })
    }

    /// The keys that can send. Fails only if there is none.
    fn load(&mut self, rpc: &Rpc) -> Result<Vec<(usize, i64)>> {
        let look_again = !self.unfunded.is_empty() && self.read_at.elapsed() >= LOOK_AGAIN;
        if self.ready.is_empty() || look_again {
            let public = self.keys.iter().map(|k| k.verifying_key().to_bytes());
            let public: Vec<_> = public.collect();
            let next = rpc.next_sequences(&public)?;
            let unfunded: Vec<_> = (0..next.len()).filter(|i| next[*i].is_none()).collect();
            for i in unfunded.iter().filter(|i| !self.unfunded.contains(i)) {
                let account = ed25519::PublicKey(public[*i]);
                let _ = crate::bot::ERR.try_send(format!(
                    "account {account} has no funds, so the bot goes on without it"
                ));
            }
            self.unfunded = unfunded;
            self.read_at = Instant::now();
            let ready = next.into_iter().enumerate();
            self.ready = ready.filter_map(|(i, seq)| Some((i, seq?))).collect();
        }
        if self.ready.is_empty() {
            bail!("none of the bot's accounts has funds");
        }
        Ok(self.ready.clone())
    }

    /// Simulates one call and, if the contract accepts it, sends it from the first account that
    /// the network takes it from. The inner `Err` is a refusal: nothing was sent.
    pub fn send_one(
        &mut self,
        rpc: &Rpc,
        contract: &str,
        function: &str,
        args: Vec<ScVal>,
    ) -> Result<Result<Sent, String>> {
        let ready = self.load(rpc)?;
        let build = |(i, seq): (usize, i64)| {
            let source = self.keys[i].verifying_key().to_bytes();
            invoke_tx(source, seq, contract, function, args.clone())
        };
        let sim = rpc.simulate_tx(build(ready[0])?)?;
        if let Err(refusal) = sim.result {
            return Ok(Err(refusal));
        }
        self.ready.clear();
        let until = Instant::now() + PATIENCE;
        let mut failed = Ok(());
        for from in ready {
            let (tx, hash) = sign(assemble(build(from)?, &sim)?, &self.keys[from.0])?;
            failed = rpc.submit(&tx, &hash, until);
            if failed.is_ok() {
                return rpc.wait(&hash, sim.valid_until(), until).map(Ok);
            }
        }
        failed.and_then(|()| bail!("no account to send from"))
    }

    /// Simulates one call and, if the contract accepts it, sends it from every account.
    /// The inner `Err` is a refusal and the ledger it was read at: nothing was sent.
    pub fn fire(
        &mut self,
        rpc: &Rpc,
        contract: &str,
        function: &str,
        args: Vec<ScVal>,
    ) -> Result<Result<Shot, (u32, String)>> {
        let ready = self.load(rpc)?;
        let build = |(i, seq): (usize, i64)| {
            let source = self.keys[i].verifying_key().to_bytes();
            invoke_tx(source, seq, contract, function, args.clone())
        };

        let start = Instant::now();
        let sim = rpc.simulate_tx(build(ready[0])?)?;
        if let Err(refusal) = sim.result {
            return Ok(Err((sim.ledger, refusal)));
        }
        let simulated = start.elapsed();
        // The footprint doesn't depend on who sends, so one simulation serves every copy.
        let signed = ready
            .iter()
            .enumerate()
            .map(|(copy, from)| {
                let tx = assemble(build(*from)?, &sim)?;
                sign_spread(tx, &self.keys[from.0], copy, ready.len())
            })
            .collect::<Result<Vec<_>>>()?;
        let signed_at = start.elapsed();
        self.ready.clear();

        // One deadline for all copies: other pools are not watched until this is over.
        let (last, until) = (sim.valid_until(), Instant::now() + PATIENCE);
        let sent: Vec<(Duration, Result<Sent>)> = std::thread::scope(|s| {
            let send = |(tx, hash): &(String, String)| {
                let accepted = rpc.submit(tx, hash, until);
                let at = start.elapsed();
                (at, accepted.and_then(|()| rpc.wait(hash, last, until)))
            };
            let threads: Vec<_> = signed.iter().map(|t| s.spawn(move || send(t))).collect();
            let join = |t: std::thread::ScopedJoinHandle<'_, (Duration, Result<Sent>)>| {
                let stopped = |_| (start.elapsed(), Err(anyhow!("the sending thread stopped")));
                t.join().unwrap_or_else(stopped)
            };
            threads.into_iter().map(join).collect()
        });
        let sent_at = sent.iter().map(|s| s.0).max().unwrap_or(signed_at);
        let copies = sent.into_iter().zip(&signed);
        let copies =
            copies.map(|((_, sent), (_, hash))| sent.map_err(|e| format!("{hash}: {e:#}")));
        Ok(Ok(Shot {
            ledger: sim.ledger,
            copies: copies.collect(),
            ms: [simulated, signed_at, sent_at].map(|t| t.as_millis() as u64),
        }))
    }
}

/// The first bits of copy `i` of `n`: 0, 1/2, 1/4, 3/4, 1/8 and so on, as bits.
fn wanted_prefix(i: usize, n: usize) -> (u32, u32) {
    let bits = n.next_power_of_two().trailing_zeros();
    let prefix = if bits == 0 {
        0
    } else {
        (i as u32).reverse_bits() >> (32 - bits)
    };
    (prefix, bits)
}

/// Signs so that the copies start with different bits. XOR with the set's hash keeps them
/// apart, so they stay spread over the ledger instead of bunching up by chance. Raises the fee
/// one stroop at a time until the hash fits: about `n` tries.
fn sign_spread(
    mut tx: Transaction,
    key: &SigningKey,
    i: usize,
    n: usize,
) -> Result<(String, String)> {
    let (prefix, bits) = wanted_prefix(i, n);
    loop {
        let (signed, hash) = sign(tx.clone(), key)?;
        if bits == 0 || first_bits(&signed, bits)? == prefix {
            return Ok((signed, hash));
        }
        tx.fee += 1;
    }
}

/// The first bits of the envelope's sha256, which is what the network sorts by.
fn first_bits(signed: &str, bits: u32) -> Result<u32> {
    let raw = TransactionEnvelope::from_xdr_base64(signed, Limits::none())?;
    let h = Sha256::digest(raw.to_xdr(Limits::none())?);
    Ok(u32::from_be_bytes([h[0], h[1], h[2], h[3]]) >> (32 - bits))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        alerts::tests::Fake,
        bot::{Chain, Live},
    };

    const C: &str = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";

    /// Made-up keys: the seed is the same byte 32 times.
    fn seeds(of: &[u8]) -> String {
        let seeds = of.iter().map(|b| ed25519::PrivateKey([*b; 32]));
        let seeds: Vec<_> = seeds.map(|k| format!("{k}")).collect();
        seeds.join(",")
    }

    fn public(b: u8) -> [u8; 32] {
        SigningKey::from_bytes(&[b; 32]).verifying_key().to_bytes()
    }

    fn sent(body: &Value) -> Transaction {
        let tx = body["params"]["transaction"].as_str().unwrap();
        match TransactionEnvelope::from_xdr_base64(tx, Limits::none()).unwrap() {
            TransactionEnvelope::Tx(e) => e.tx,
            _ => panic!(),
        }
    }

    /// A network at ledger 100 that accepts every call. `funded` accounts exist, `poor` ones can't
    /// pay, and with `drops` no transaction gets into a ledger.
    fn network(funded: &'static [u8], poor: &'static [u8], drops: bool) -> (Fake, Rpc) {
        let account = move |key: &Value| {
            let key = LedgerKey::from_xdr_base64(key.as_str().unwrap(), Limits::none()).unwrap();
            let LedgerKey::Account(LedgerKeyAccount { account_id }) = key else {
                panic!()
            };
            let PublicKey::PublicKeyTypeEd25519(Uint256(id)) = &account_id.0;
            funded.iter().find(|b| public(**b) == *id)?;
            let entry = LedgerEntryData::Account(AccountEntry {
                account_id,
                seq_num: SequenceNumber(41),
                ..Default::default()
            });
            Some(json!({"xdr": entry.to_xdr_base64(Limits::none()).unwrap()}))
        };
        let fake = Fake::answering(move |body| {
            let none = Limits::none;
            let result = match body["method"].as_str().unwrap() {
                "getLedgerEntries" => {
                    let keys = body["params"]["keys"].as_array().unwrap();
                    json!({"entries": keys.iter().filter_map(account).collect::<Vec<_>>()})
                }
                "simulateTransaction" => {
                    let data = SorobanTransactionData::default().to_xdr_base64(none());
                    json!({"latestLedger": 100, "minResourceFee": "1000", "transactionData": data.unwrap(),
                        "results": [{"xdr": ScVal::Void.to_xdr_base64(none()).unwrap()}]})
                }
                "sendTransaction" => {
                    let MuxedAccount::Ed25519(Uint256(from)) = sent(body).source_account else {
                        panic!()
                    };
                    let pays = !poor.iter().any(|b| public(*b) == from);
                    json!({"status": if pays { "PENDING" } else { "ERROR" }})
                }
                _ if drops => json!({"status": "NOT_FOUND", "latestLedger": 103}),
                _ => json!({"status": "SUCCESS", "ledger": 101, "createdAt": "1000"}),
            };
            (200, json!({ "result": result }).to_string())
        });
        let rpc = Rpc::new(vec![fake.url.clone()], Duration::from_secs(3));
        (fake, rpc)
    }

    fn sent_from(fake: &Fake) -> Vec<Transaction> {
        let all = fake.bodies().into_iter();
        let all = all.filter(|b| b["method"] == "sendTransaction");
        all.map(|b| sent(&b)).collect()
    }

    #[test]
    fn an_account_without_funds_costs_only_its_own_trigger() {
        let (_fake, rpc) = network(&[2, 3], &[], false);
        let mut v = Volley::new(&seeds(&[1, 2, 3])).unwrap();
        let shot = v.fire(&rpc, C, "trigger", vec![]).unwrap().unwrap();
        assert_eq!(shot.copies.iter().flatten().count(), 2);
        assert_eq!((shot.copies.len(), &v.unfunded), (2, &vec![0]));
        let mut none = Volley::new(&seeds(&[1, 4])).unwrap();
        assert!(none.fire(&rpc, C, "trigger", vec![]).is_err());
    }

    #[test]
    fn recover_goes_on_to_the_next_account() {
        // The first has no account, the second can't pay.
        let (fake, rpc) = network(&[2, 3], &[2], false);
        let mut bot = Live {
            rpc,
            policy: C.into(),
            volley: Volley::new(&seeds(&[1, 2, 3])).unwrap(),
            shot: None,
        };
        let target = format!("{C}:{C}").parse().unwrap();
        let sent = bot.call(&target, "recover").unwrap().unwrap();
        assert_eq!(sent.status, "SUCCESS");
        let from: Vec<_> = sent_from(&fake)
            .into_iter()
            .map(|tx| tx.source_account)
            .collect();
        assert_eq!(
            from,
            [2, 3].map(|b| MuxedAccount::Ed25519(Uint256(public(b))))
        );
    }

    #[test]
    fn dropped_triggers_expire_and_give_up_together() {
        let (fake, rpc) = network(&[1, 2, 3, 4], &[], true);
        let mut v = Volley::new(&seeds(&[1, 2, 3, 4])).unwrap();
        let start = Instant::now();
        let shot = v.fire(&rpc, C, "trigger", vec![]).unwrap().unwrap();
        assert_eq!((shot.copies.len(), shot.hit().is_none()), (4, true));
        for tx in sent_from(&fake) {
            let Preconditions::V2(p) = tx.cond else {
                panic!("no limit")
            };
            // Valid up to 103, where the network is now. The limit itself is not included.
            assert_eq!(p.ledger_bounds.unwrap().max_ledger, 104);
        }
        // A node that stands still, or doesn't answer, ends it at the deadline.
        let until = || Instant::now() + Duration::from_millis(300);
        assert!(rpc.wait("aa", 999, until()).is_err());
        let hangs = Rpc::new(vec![Fake::new(&[0; 9]).url], Duration::from_secs(60));
        assert!(hangs.wait("aa", 999, until()).is_err());
        assert!(start.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn the_same_key_twice_is_refused_without_printing_it() {
        let twice = seeds(&[1, 2, 1]);
        let e = format!("{:#}", Volley::new(&twice).err().unwrap());
        assert!(e.contains("keys 1 and 3 are the same"), "{e}");
        assert!(!twice.split(',').any(|seed| e.contains(seed)));
    }

    #[test]
    fn copies_start_with_different_bits() {
        for n in [1, 2, 3, 4, 8] {
            let mut seen: Vec<u32> = (0..n)
                .map(|i| {
                    let key = SigningKey::from_bytes(&[i as u8 + 1; 32]);
                    let source = key.verifying_key().to_bytes();
                    let tx = invoke_tx(source, 7, C, "trigger", vec![]).unwrap();
                    let (signed, _) = sign_spread(tx, &key, i, n).unwrap();
                    let (want, bits) = wanted_prefix(i, n);
                    let got = if bits == 0 {
                        0
                    } else {
                        first_bits(&signed, bits).unwrap()
                    };
                    assert_eq!(got, want);
                    got
                })
                .collect();
            seen.sort_unstable();
            seen.dedup();
            assert_eq!(seen.len(), n);
        }
    }

    /// How often one attack comes before all of `n` triggers, over made-up ledgers.
    fn attack_first(n: usize, spread: bool) -> f64 {
        let hash = |s: String| -> [u8; 32] { Sha256::digest(s).into() };
        let rounds = 20_000;
        let lost = (0..rounds).filter(|r| {
            let set = hash(format!("set {r}"));
            let place =
                |h: [u8; 32]| -> Vec<u8> { h.iter().zip(set).map(|(a, b)| a ^ b).collect() };
            let attack = place(hash(format!("attack {r}")));
            (0..n).all(|i| {
                let (prefix, bits) = wanted_prefix(i, n);
                let fits =
                    |h: &[u8; 32]| !spread || bits == 0 || u32::from(h[0]) >> (8 - bits) == prefix;
                let tries = (0..).map(|t| hash(format!("trigger {r} {i} {t}")));
                attack < place(tries.into_iter().find(|h| fits(h)).unwrap())
            })
        });
        lost.count() as f64 / f64::from(rounds)
    }

    #[test]
    fn odds_in_the_docs() {
        for (n, spread, want) in [
            (1, false, 1.0 / 2.0),
            (4, false, 1.0 / 5.0),
            (2, true, 1.0 / 4.0),
            (4, true, 1.0 / 8.0),
            (8, true, 1.0 / 16.0),
        ] {
            let got = attack_first(n, spread);
            assert!((got - want).abs() < 0.015, "{n} {spread}: {got}");
        }
    }
}
