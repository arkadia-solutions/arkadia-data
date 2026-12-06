"""
Helpers for putting AK-Data (Arkadia Data Format) in front of a model.

Models read AK-Data without instructions in most cases, but a one-line hint
removes the remaining ambiguity (positional records) for ~95 tokens.
"""

from __future__ import annotations

from typing import Any

from .encode import encode as _encode

HINT = (
    "Data is in AK-Data format: <field:type,...> is a header; (v1,v2) is a "
    "record whose values follow the header order; name:value inside ( ) gives "
    "a field by name; [..] is a list; <[...]> describes every record in the "
    "list; <type> before a value overrides its type; %true %false %null are "
    "constants; a record with fewer values has only the first fields; "
    "//$size=N// is the number of items in a list."
)

HINT_SHORT = "AK-Data: <header> lists field names; (a,b) records follow header order."

# The full definition: paste it with the data into any chat model.
FORMAT_DEFINITION = """\
AK-DATA (Arkadia Data Format): <a:type,b:type> is a header; (v1,v2) is a record whose values follow the header order.
<[a:type,...]>[(...),(...)] is a list of records sharing that header; headers nest, e.g. items:<[sku:string,qty:number]>.
In ( ), name:value gives a field by name and the next values follow it; (,v) skips a field; <type> before a value overrides its type.
Strings are quoted; numbers as in JSON; constants are %true, %false, %null; /*...*/, $attr, #tag are metadata, not data.
A record with fewer values than its header has only the first fields; //$size=N// before list items is their count."""

TOON_DEFINITION = """\
TOON (Token-Oriented Object Notation) — how to read it:
- Indentation shows nesting; "key: value" is a field.
- key[N]{f1,f2,...}: is followed by N rows of comma-separated values in field order.
- key[N]: a,b,c is a list of N values; "- " starts an item of a list of objects."""


def answer_instruction(header: str) -> str:
    """Asks for the answer in AK-Data with a given header (fewer output tokens)."""
    return (
        "Answer in AK-DATA only (no prose, no code fences), using exactly this "
        f"header and one record per result:\n{header}"
    )


def to_prompt(
    data: Any, *, hint: bool = True, compact: bool = True, label: str = "data"
) -> str:
    """
    A ready-to-paste block for a system prompt or a tool result:

        Data is in AK-Data format: ...
        <data>
        <[id:number,name:string]>[(1,"Ada"),(2,"Alan")]
        </data>
    """
    body = _encode(data, {"compact": compact, "escape_new_lines": compact})
    parts = [HINT] if hint else []
    parts.append(f"<{label}>\n{body}\n</{label}>")
    return "\n".join(parts)


# The example data is shown as a filled answer up to this length (characters).
EXAMPLE_LIMIT = 600


def answer_prompt(example: Any, *, definition: bool = True, width: int = 80) -> str:
    """
    Instructions for a model to answer in AK-DATA shaped like ``example``,
    ready to paste after a question (the same text as ``ak-data FILE
    --prompt-output`` and npm ``answerPrompt``): what to write, the format
    definition (optional), the header to start with, the shape to fill — types
    where the values go, one record per item — and, when it is short, the
    example itself as a filled answer.
    """
    from .api import dumps
    from .layout import pretty

    def template(include_schema: bool) -> str:
        return _encode(
            example,
            {
                "compact": True,
                "escape_new_lines": True,
                "prompt_output": True,
                "include_schema": include_schema,
            },
        )

    full = template(True)
    body = template(False)
    header = (full[: -len(body)] if body and full.endswith(body) else full).strip()
    shape = pretty(body, width)
    parts = ["Answer in AK-DATA only: no prose, no code fences."]
    if definition:
        parts.append(FORMAT_DEFINITION)
    if header:
        parts.append(f"Start the answer with exactly this header:\n{header}")
    parts.append(
        "Then the values, in the order of the header. The shape to fill (a type "
        'stands where a value goes; a record followed by "repeat" is written once '
        f"per item):\n{shape}"
    )
    filled = dumps(example)
    if len(filled) <= EXAMPLE_LIMIT:
        parts.append(
            "A filled answer looks like this (values by position, no names):\n" + filled
        )
    parts.append(
        "Rules: strings in double quotes; numbers without units or thousands "
        "separators; %true, %false, %null (%null for an unknown value); a value of "
        'another type than its field is written <type> value, e.g. <string> "n/a".'
    )
    return "\n\n".join(parts) + "\n"


def output_instructions(example: Any) -> str:
    """Older name of :func:`answer_prompt` (kept for compatibility)."""
    return answer_prompt(example)
