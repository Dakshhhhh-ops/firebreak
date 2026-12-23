//! One trigger from each of several accounts, all in the first ledger after the price.
//!
//! Transactions that touch the same pool run in the order of
//! `sha256(signed envelope) XOR sha256(transaction set)`. The bid doesn't count, and nobody
//! knows the set in advance, so against one attack a single trigger comes first half the
//! time. More triggers come first more often. See docs/RACE.md.

use super::*;
use std::time::Instant;

pub struct Volley {
    keys: Vec<SigningKey>,
    /// Next sequence number of each key, read before it is needed.
    sequences: Option<Vec<i64>>,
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
        Ok(Volley {
            keys: keys.collect::<Result<_>>()?,
            sequences: None,
        })
    }

    pub fn first_key(&self) -> &SigningKey {
        &self.keys[0]
    }

    /// Call this after using one of the keys elsewhere.
    pub fn forget_sequences(&mut self) {
        self.sequences = None;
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
        if self.sequences.is_none() {
            let next = |k: &SigningKey| rpc.next_sequence(k.verifying_key().to_bytes());
            self.sequences = Some(self.keys.iter().map(next).collect::<Result<_>>()?);
        }
        let sequences = self.sequences.as_deref().unwrap_or_default();
        let build = |k: &SigningKey, seq: i64| {
            let source = k.verifying_key().to_bytes();
            invoke_tx(source, seq, contract, function, args.clone())
        };

        let start = Instant::now();
        let sim = rpc.simulate_tx(build(&self.keys[0], sequences[0])?)?;
        if let Err(refusal) = sim.result {
            return Ok(Err((sim.ledger, refusal)));
        }
        let simulated = start.elapsed();
        // The footprint doesn't depend on who sends, so one simulation serves every copy.
        let signed = (0..self.keys.len())
            .map(|i| {
                let tx = assemble(build(&self.keys[i], sequences[i])?, &sim.raw)?;
                sign_spread(tx, &self.keys[i], i, self.keys.len())
            })
            .collect::<Result<Vec<_>>>()?;
        let signed_at = start.elapsed();
        self.sequences = None;

        let accepted: Vec<Result<()>> = std::thread::scope(|s| {
            let send = |(tx, hash): &(String, String)| rpc.submit(tx, hash);
            let threads: Vec<_> = signed.iter().map(|t| s.spawn(move || send(t))).collect();
            let join = |t: std::thread::ScopedJoinHandle<'_, Result<()>>| {
                t.join()
                    .unwrap_or_else(|_| bail!("the sending thread stopped"))
            };
            threads.into_iter().map(join).collect()
        });
        let sent_at = start.elapsed();
        let result = |(accepted, (_, hash)): (Result<()>, &(String, String))| {
            let sent = accepted.and_then(|()| rpc.wait(hash));
            sent.map_err(|e| format!("{hash}: {e:#}"))
        };
        Ok(Ok(Shot {
            ledger: sim.ledger,
            copies: accepted.into_iter().zip(&signed).map(result).collect(),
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

    const C: &str = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";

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
