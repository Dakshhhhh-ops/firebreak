//! Prints eval/compare/results.json (`make compare`), with `three` eval/compare/three.json (`make
//! compare-three`), with `past` eval/compare/past.json
//! (`make compare-past`), or with `costs` what one loan costs in each design, which needs the built contracts (`FIREBREAK_WASM_DIR`).
use firebreak_compare::{costs, everything, where_the_door_judges_the_feed, with_three_sources};

fn main() {
    let results = match std::env::args().nth(1).as_deref() {
        None => everything(),
        Some("three") => with_three_sources(),
        Some("past") => where_the_door_judges_the_feed(),
        Some("costs") => costs(),
        Some(other) => panic!("unknown: {other}"),
    };
    println!("{}", serde_json::to_string_pretty(&results).unwrap());
}
