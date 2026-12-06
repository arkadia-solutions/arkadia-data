//! Shared vectors (tests/fixtures/conformance.json, the same in Python and npm).

fn corpus() -> serde_json::Value {
    serde_json::from_str(include_str!("fixtures/conformance.json")).unwrap()
}

/// JSON text: equal only with the same key order.
fn ordered(v: &serde_json::Value) -> String {
    serde_json::to_string(v).unwrap()
}

#[test]
fn shared_semantic_corpus() {
    for data in corpus()["cases"].as_array().unwrap() {
        for text in [
            arkadia_data::encode(data),
            arkadia_data::encode_pretty(data),
        ] {
            let back = arkadia_data::decode(&text).unwrap();
            assert_eq!(ordered(&back), ordered(data), "{text}");
        }
    }
}

#[test]
fn decode_vectors() {
    for case in corpus()["decode"].as_array().unwrap() {
        let text = case["akd"].as_str().unwrap();
        let value = arkadia_data::decode(text).unwrap_or_else(|e| panic!("{text}: {e}"));
        assert_eq!(ordered(&value), ordered(&case["json"]), "{text}");
    }
}

#[test]
fn error_vectors() {
    for case in corpus()["errors"].as_array().unwrap() {
        let text = case["akd"].as_str().unwrap();
        let d = arkadia_data::decode_lenient(text);
        let first = d
            .errors
            .first()
            .unwrap_or_else(|| panic!("{text}: no error"));
        assert_eq!(first.message, case["error"].as_str().unwrap(), "{text}");
        assert_eq!(
            first.position as u64,
            case["position"].as_u64().unwrap(),
            "{text}"
        );
    }
}

#[test]
fn keep_type_vectors() {
    for case in corpus()["keep_type"].as_array().unwrap() {
        let (from, to) = (case["from"].as_str().unwrap(), case["to"].as_str().unwrap());
        assert_eq!(arkadia_data::canonical_keep_header(from).unwrap(), to);
        // Encoding again changes nothing, and the data stays the same.
        assert_eq!(arkadia_data::canonical_keep_header(to).unwrap(), to);
        assert_eq!(
            arkadia_data::decode(to).unwrap(),
            arkadia_data::decode(from).unwrap()
        );
    }
    assert!(arkadia_data::canonical_keep_header("<a:number>(\"x\")").is_err());
}

#[test]
fn migrate_vectors() {
    for case in corpus()["migrate"].as_array().unwrap() {
        let (from, to) = (case["from"].as_str().unwrap(), case["to"].as_str().unwrap());
        assert_eq!(arkadia_data::migrate(from), to);
        assert_eq!(arkadia_data::migrate(to), to);
    }
}

#[test]
fn answer_prompt_vectors() {
    for case in corpus()["answer_prompt"].as_array().unwrap() {
        let text = arkadia_data::prompt::answer_prompt(
            &case["example"],
            case["definition"].as_bool().unwrap(),
            case["width"].as_u64().unwrap() as usize,
        );
        assert_eq!(text, case["text"].as_str().unwrap());
    }
}
