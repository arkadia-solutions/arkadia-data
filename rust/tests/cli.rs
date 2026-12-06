//! The `ak-data` command: invalid AK-DATA is an error — a message with a
//! caret on stderr, nothing on stdout, exit code 1 (`--lenient`: the partial
//! result, exit 0).

use std::io::Write;
use std::process::{Command, Output, Stdio};

fn run(args: &[&str], stdin: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_ak-data"))
        .args(args)
        .arg("--no-color")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("ak-data");
    // A command that stops early (wrong usage) does not read stdin.
    let _ = child.stdin.take().unwrap().write_all(stdin.as_bytes());
    child.wait_with_output().unwrap()
}

const INVALID: [&str; 4] = [
    "<a:number>(1",     // record not closed
    "<a:number>(1, ?)", // unknown character
    "[1, 2",            // list not closed
    "<a:number>(true)", // a 0.3 constant
];

#[test]
fn invalid_input_is_an_error_without_output() {
    for text in INVALID {
        for args in [
            vec!["-t", "json-min"],
            vec!["-c"],
            vec!["-t", "toon"],
            vec!["-o", "cli-test-never-written.akd"],
            vec!["history"],
            vec!["diff", "-", "<a:number>(1)"],
            vec!["merge", "-", "<a:number>(1)"],
            vec!["apply", "-", "<a:number>(1)"],
        ] {
            let out = run(&args, text);
            assert_eq!(out.status.code(), Some(1), "{args:?} {text}");
            assert!(
                out.stdout.is_empty(),
                "{args:?} {text}: stdout {:?}",
                String::from_utf8_lossy(&out.stdout)
            );
            let err = String::from_utf8_lossy(&out.stderr);
            assert!(
                err.contains('^') && err.contains("decode error"),
                "{args:?} {text}: {err}"
            );
        }
    }
}

#[test]
fn lenient_prints_the_partial_result() {
    let out = run(&["-t", "json-min", "--lenient"], "<a:number>(1");
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), r#"{"a":1}"#);
    assert!(String::from_utf8_lossy(&out.stderr).contains("partial result"));
}

#[test]
fn names_and_empty_slots_are_valid() {
    let out = run(&["-t", "json-min"], "<a:number,b:number>(b:3)");
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), r#"{"b":3}"#);
    let out = run(&["-t", "json-min"], "<a:number,b:number>(,3)");
    assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), r#"{"b":3}"#);
}

#[test]
fn prompt_output_is_a_prompt_to_paste() {
    let data = r#"{"items":[{"sku":"KB","qty":2}]}"#;
    let out = run(&["--prompt-output"], data);
    assert_eq!(out.status.code(), Some(0));
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.starts_with("Answer in AK-DATA only"), "{text}");
    assert!(text.contains("AK-DATA (Arkadia Data Format)"));
    assert!(text.contains("exactly this header:\n<items:<[sku:string,qty:number]>>"));
    assert!(text.contains(r#"<items:<[sku:string,qty:number]>>([("KB",2)])"#));
    let short = run(&["--prompt-output", "--no-definition"], data);
    assert!(!String::from_utf8_lossy(&short.stdout).contains("Arkadia Data Format"));
    let shape = run(&["--prompt-output", "--no-instructions"], data);
    assert!(String::from_utf8_lossy(&shape.stdout).starts_with("<items:"));
}

#[test]
fn migrate_rewrites_0_3_text() {
    let out = run(&["migrate"], "{id:1,ok:true,tags:[x]}");
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        r#"(id:1,ok:%true,tags:["x"])"#
    );
}

#[test]
fn strict_is_still_accepted() {
    let out = run(&["-t", "json-min", "--strict"], "<a:number>(1");
    assert_eq!(out.status.code(), Some(1));
    assert!(out.stdout.is_empty());
    let out = run(&["-t", "json-min", "--strict"], "<a:number>(1)");
    assert_eq!(out.status.code(), Some(0));
}

/// Exit code 2: an unknown command or flag, a file that is not there.
#[test]
fn wrong_usage_is_exit_2() {
    for args in [
        vec!["frobnicate"],
        vec!["-t", "json", "--colour"],
        vec!["-x"],
        vec!["no-such-file.akd"],
        vec!["read", "no-such-file.akd"],
        vec!["diff", "no-such-file.akd", "(a:1)"],
        vec!["migrate", "no-such-file.akd", "-w"],
        vec!["info", "no-such-section"],
    ] {
        let out = run(&args, "<a:number>(1)");
        assert_eq!(out.status.code(), Some(2), "{args:?}");
        assert!(out.stdout.is_empty(), "{args:?}");
    }
}
