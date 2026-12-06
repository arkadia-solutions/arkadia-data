"""Shared vectors (tests/fixtures/conformance.json, the same in Rust and npm)."""

import json
from pathlib import Path

import arkadia.data as ak
from arkadia.data.decode import decode

CORPUS = json.loads((Path(__file__).parent / "fixtures/conformance.json").read_text())


def ordered(value):
    """JSON text: equal only with the same key order."""
    return json.dumps(value, ensure_ascii=False)


def test_shared_semantic_corpus():
    for data in CORPUS["cases"]:
        for indent in [None, 2]:
            # Lossless, key order included.
            assert ordered(ak.loads(ak.dumps(data, indent=indent))) == ordered(data)


def test_decode_vectors():
    for case in CORPUS["decode"]:
        result = decode(case["akd"])
        assert not result.errors, case["akd"]
        assert ordered(result.node.dict()) == ordered(case["json"]), case["akd"]


def test_error_vectors():
    for case in CORPUS["errors"]:
        first = decode(case["akd"]).errors[0]
        assert (first.message, first.position) == (case["error"], case["position"])


def test_migrate_vectors():
    for case in CORPUS["migrate"]:
        assert ak.migrate(case["from"]) == case["to"]
        assert ak.migrate(case["to"]) == case["to"]


def test_answer_prompt_vectors():
    for case in CORPUS["answer_prompt"]:
        text = ak.answer_prompt(
            case["example"], definition=case["definition"], width=case["width"]
        )
        assert text == case["text"]
