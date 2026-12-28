//! What a loan in a box costs on the copies, next to the same loan through the lock without one.
//!
//!     cargo run --locked --release -p firebreak-replay-lab --bin rehearsal boxes <folder>
//!
//! The folder holds the new files: door, switch and box. "Without a box" is the same door behind the
//! deployed switch, so the difference is what the box and its switch cost. The ceiling is wide open here,
//! because a refused loan costs less.
use super::*;

/// Opens the box of `user`, who has nothing in it yet.
pub fn open(w: &World, user: &Address) -> Address {
    let switch = &w.lock.as_ref().unwrap().switch;
    let call = |name: &str| -> Address {
        let args = soroban_sdk::vec![&w.e, user.to_val()];
        w.e.invoke_contract(switch, &Symbol::new(&w.e, name), args)
    };
    let ScAddress::Contract(ContractId(Hash(id))) = (&call("box_of")).into() else {
        unreachable!()
    };
    w.source.hashes.borrow_mut().push(id);
    call("open_box")
}

pub fn ask(w: &World, of: &Address, list: Requests) -> String {
    let args = soroban_sdk::vec![&w.e, w.list(list).to_val()];
    let submit = Symbol::new(&w.e, "submit");
    match w
        .e
        .try_invoke_contract::<(), soroban_sdk::Error>(of, &submit, args)
    {
        Ok(Ok(())) => DONE.into(),
        other => format!("{other:?}"),
    }
}

/// Somebody with collateral and debt in all three assets asks for all three at once.
fn three_assets(name: &str, files: Files, ceilings: Prices) -> Used {
    let mut w = World::with_files(name, files);
    w.put_in(2, ceilings);
    let user = w.somebody();
    let boxed = files.len() > 2;
    let who = if boxed { open(&w, &user) } else { user };
    let start = [
        (SUPPLY_COLLATERAL, "XLM", 50_000 * UNIT),
        (BORROW, "USDC", 100 * UNIT),
        (BORROW, "EURC", 100 * UNIT),
    ];
    let more = [
        (SUPPLY_COLLATERAL, "XLM", 100 * UNIT),
        (BORROW, "USDC", UNIT),
        (BORROW, "EURC", UNIT),
        (WITHDRAW_COLLATERAL, "XLM", 50 * UNIT),
    ];
    let go = |w: &World, who: &Address, list: Requests| match boxed {
        true => ask(w, who, list),
        false => w.ask(who, None, list),
    };
    for _ in 0..2 {
        let (real, _) = w.newest();
        w.next(real, real);
    }
    assert_eq!(go(&w, &who, &start), DONE);
    w.renew();
    let who = moved(&w.e, &who);
    assert_eq!(go(&w, &who, &more), DONE);
    w.complete();
    let r = w.e.cost_estimate().resources();
    let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
    [
        r.instructions,
        r.mem_bytes,
        entries.into(),
        r.write_entries.into(),
    ]
}

pub fn measure(folder: &str, loans: &[Value]) {
    let read = |name: &str| -> &'static [u8] {
        let path = format!("{folder}/firebreak_{name}.wasm");
        std::fs::read(path).unwrap().leak()
    };
    let without: Files = std::vec![switch::WASM, read("door")].leak();
    let with: Files = std::vec![read("switch"), read("door"), read("box")].leak();
    let mb = |bytes: i64| bytes as f64 / 1_048_576.0;
    for name in POOLS {
        let ours = |l: &&Value| l["pool"] == name && !flash(l);
        let loans: Vec<Value> = loans.iter().filter(ours).cloned().collect();
        let all = World::new(name).deposits();
        let limits = limits(&World::new(name));
        let run = &|files: Option<Files>| {
            let mut w = World::with_files(name, files.unwrap_or(DEPLOYED));
            if files.is_some() {
                w.put_in(2, all);
            }
            let out = replay(&mut w, &loans);
            w.complete();
            out
        };
        let (plain, lock, boxed) = std::thread::scope(|s| {
            let runs = [None, Some(without), Some(with)].map(|f| s.spawn(move || run(f)));
            runs.map(|r| r.join().unwrap()).into()
        });
        println!("{name}: {} real loans that are no flash loans", loans.len());
        println!("bytes: assets, at the pool, with the lock, with a box, real transaction, that with a box");
        let (mut most, mut own) = ([0i64; 3], Vec::new());
        for ((p, l), b) in plain.iter().zip(&lock).zip(&boxed) {
            assert!(p.answer == DONE && p.same && l.same && b.same, "{}", b.tx);
            // The rule refuses some loans.
            if l.answer != DONE || b.answer != DONE {
                println!(
                    "without a box {}, with one {}: {}",
                    l.answer, b.answer, b.tx
                );
                continue;
            }
            let whole: [i64; 2] = std::array::from_fn(|i| b.real[i] + b.used[i] - p.used[i]);
            let row = [p.used[1], l.used[1], b.used[1], b.real[1], whole[1]];
            println!("{} {row:?} {}", b.assets, &b.tx[..12]);
            own.push(b.used[1] - l.used[1]);
            most = [
                most[0].max(b.used[1]),
                most[1].max(whole[1]),
                most[2].max(whole[0]),
            ];
        }
        own.sort();
        let three = [without, with].map(|files| three_assets(name, files, all));
        println!("{name}, of {:.1} MB:", mb(limits[1]));
        println!("  the box itself {:?} to {:?} bytes", own[0], own.last());
        println!("  heaviest loan in a box {:.1} MB", mb(most[0]));
        println!(
            "  heaviest real transaction with a box {:.1} MB, {} instructions",
            mb(most[1]),
            most[2]
        );
        println!("  three assets at once {three:?} (instructions, bytes, entries, written)");
    }
}
