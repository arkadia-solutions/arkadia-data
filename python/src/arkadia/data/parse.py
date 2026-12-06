# parse.py
"""
JSON → Node converter.
"""

from typing import Any, Dict, List, Optional

from .Node import Node
from .Schema import Schema, SchemaKind


class EncodingError(Exception):
    pass


# --------------------------------------------------------------
# Helper: Type Wrapper
# --------------------------------------------------------------
class PrimitiveType:
    def __init__(self, name: str):
        self.name = name

    def __repr__(self):
        return self.name


TYPE_STRING = PrimitiveType("string")
TYPE_NUMBER = PrimitiveType("number")
TYPE_BOOL = PrimitiveType("bool")
TYPE_NULL = PrimitiveType("null")
TYPE_ANY = PrimitiveType("any")

# --------------------------------------------------------------
# Primitive → Node(primitive)
# --------------------------------------------------------------


def parse_primitive(v: Any) -> Node:
    if isinstance(v, str):
        schema = Schema(kind=SchemaKind.PRIMITIVE, type_name=str(TYPE_STRING))
    elif isinstance(v, bool):
        schema = Schema(kind=SchemaKind.PRIMITIVE, type_name=str(TYPE_BOOL))
    elif isinstance(v, (int, float)):
        schema = Schema(kind=SchemaKind.PRIMITIVE, type_name=str(TYPE_NUMBER))
    elif v is None:
        schema = Schema(kind=SchemaKind.PRIMITIVE, type_name=str(TYPE_NULL))
    else:
        raise EncodingError(f"Unsupported primitive: {v}")

    return Node(schema=schema, value=v)


# --------------------------------------------------------------
# List → Node(list)
# --------------------------------------------------------------


def parse_list(arr: List[Any]) -> Node:
    # 1. EMPTY LIST
    # If the list is empty, we default to a List of Any.
    if len(arr) == 0:
        element_schema = Schema(kind=SchemaKind.PRIMITIVE, type_name="any")
        list_schema = Schema(kind=SchemaKind.LIST, element=element_schema)
        return Node(schema=list_schema, elements=[])

    # 2. PARSE ALL ITEMS
    parsed_items = [parse(v) for v in arr]

    unified_element_schema = _element_schema(parsed_items)

    # 4. FINALIZE
    list_schema = Schema(
        kind=SchemaKind.LIST, type_name="list", element=unified_element_schema
    )

    return Node(schema=list_schema, elements=parsed_items)


def _common_type(schemas: List[Schema]) -> Optional[str]:
    """
    The most frequent non-null primitive type (first seen wins ties), or None
    when there is none. Nulls never need a type tag, so they do not vote.
    """
    counts: Dict[str, int] = {}
    for sc in schemas:
        if sc.kind == SchemaKind.PRIMITIVE and sc.type_name != "null":
            counts[sc.type_name] = counts.get(sc.type_name, 0) + 1
    if not counts:
        return None
    return max(counts.items(), key=lambda kv: kv[1])[0]


def header_safe(key: str) -> bool:
    """A header names every field; only the empty key has no header name
    (a record with it is written without a header: (``:1))."""
    return key != ""


def _element_schema(items: List[Node]) -> Schema:
    """
    The header schema of a list.

    Lists of records get one header with every field of the records, in the
    order the fields are first seen. Under it a record writes the values that follow the
    header order positionally and names the others (name:value), so every
    record keeps its own key order and missing fields are simply left out.
    A list that is mostly not records, or whose records share no field, gets
    no record header (each record is written with its names).
    """
    first = items[0].schema
    if first.kind == SchemaKind.PRIMITIVE:
        # The most common non-null type; other values get an inline <type> tag.
        common = _common_type([i.schema for i in items])
        if common and common != first.type_name:
            return Schema(kind=SchemaKind.PRIMITIVE, type_name=common)
        return first
    if first.kind != SchemaKind.RECORD:
        # Lists: the first element sets the type; others are tagged.
        return first

    records = [i for i in items if i.schema.kind == SchemaKind.RECORD]
    if not records or len(records) * 2 < len(items):
        return Schema(kind=SchemaKind.PRIMITIVE, type_name="any")
    freq: Dict[str, int] = {}
    base: Dict[str, Schema] = {}
    for r in records:
        for name, child in r.fields.items():
            if not header_safe(name):
                continue
            freq[name] = freq.get(name, 0) + 1
            if name not in base:
                base[name] = child.schema
    if not base or (len(records) >= 2 and max(freq.values()) < 2):
        # No field shared by two records: a header would only repeat names.
        return Schema(kind=SchemaKind.PRIMITIVE, type_name="any")
    names = list(base)  # first-seen order
    element = Schema(kind=SchemaKind.RECORD)
    for name in names:
        field = base[name]
        if field.kind == SchemaKind.PRIMITIVE:
            common = _common_type(
                [r.fields[name].schema for r in records if name in r.fields]
            )
            if common and common != field.type_name:
                field = Schema(kind=SchemaKind.PRIMITIVE, type_name=common, name=name)
        element.add_field(field)
    return element


# --------------------------------------------------------------
# Dict → Node(record)
# --------------------------------------------------------------


def parse_dict(obj: Dict[str, Any]) -> Node:
    """
    JSON objects → named records.
    """
    fields_data = {}

    schema = Schema(kind=SchemaKind.RECORD)

    for key, raw_value in obj.items():
        child_node = parse(raw_value)

        child_node.schema.name = key

        fields_data[key] = child_node

        schema.add_field(child_node.schema)

    if not all(header_safe(k) for k in obj):
        # A key a header cannot spell: the record is written by name.
        schema.clear_fields()

    return Node(schema=schema, fields=fields_data)


# --------------------------------------------------------------
# Main entrypoint
# --------------------------------------------------------------


def parse(value: Any) -> Node:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return parse_primitive(value)

    if isinstance(value, list):
        return parse_list(value)

    if isinstance(value, dict):
        return parse_dict(value)

    raise EncodingError(f"Unsupported structure type: {type(value)}")
