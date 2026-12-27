//! Cuts the price door's own arithmetic out of its deployed source file. The proofs run on those
//! very lines, so there is no copy that could drift.

use std::{env, fs, path::Path};

const DOOR: &str = "../../contracts/firebreak-door/src/lib.rs";
const FUNCTIONS: [&str; 7] = [
    "mul_div_up",
    "still_owed",
    "counted",
    "count",
    "hour",
    "left",
    "roll",
];

fn main() {
    println!("cargo::rerun-if-changed={DOOR}");
    let door = fs::read_to_string(DOOR).unwrap();
    let cut = |start: &str, end: &str| {
        let from = door.find(start).unwrap_or_else(|| panic!("no {start}"));
        let len = door[from..].find(end).unwrap() + end.len();
        door[from..from + len].to_owned()
    };
    let mut lines = cut("\nconst DAY:", ";\n") + &cut("\nconst RATE:", ";\n");
    for name in FUNCTIONS {
        lines += &cut(&format!("\nfn {name}("), "\n}\n");
    }
    let out = env::var("OUT_DIR").unwrap();
    fs::write(Path::new(&out).join("door.rs"), lines).unwrap();
}
