from utils import assert_roundtrip

from arkadia.data import decode

# ==================================================================================
# 1. DECODING TESTS (String -> Node)
# ==================================================================================


def test_decode_and_encode_primitives():
    """
    Validates that basic types are parsed correctly (Decode)
    and then encoded back to a string representation correctly (Encode).
    """
    cases = [
        # (Input Text, Expected Python Value, Expected Encoded Output)
        # Note: Encoded output usually matches input for simple primitives,
        # but strings might have specific quoting.
        ("123", 123, "<number>123"),
        ("-50", -50, "<number>-50"),
        ('"hello"', "hello", '<string>"hello"'),
        ('"hello world"', "hello world", '<string>"hello world"'),
        ("%true", True, "<bool>%true"),
        ("%false", False, "<bool>%false"),
        ("%null", None, "<null>%null"),
    ]

    for text, expected_val, expected_enc in cases:
        # 1. DECODE
        res = decode(text, "", debug=False)

        assert not res.errors, f"Parsing failed for input: {text}. Errors: {res.errors}"
        assert res.node.value == expected_val
        assert res.node.is_primitive, f"Node for '{text}' should be primitive"

        # 2. ENCODE
        encoded_str = res.node.encode(
            config={"colorize": False, "compact": True}
        ).strip()

        assert encoded_str == expected_enc, (
            f"Encoding mismatch. Got '{encoded_str}', expected '{expected_enc}'"
        )


def test_decode_floats():
    """Validates that floating point numbers are parsed correctly."""
    cases = [("12.34", 12.34), ("-0.005", -0.005), ("0.0", 0.0)]
    for text, expected in cases:
        res = decode(text)
        assert not res.errors
        assert res.node.value == expected
        assert isinstance(res.node.value, float)


def test_decode_named_record():
    """Validates records with names (key:value)."""
    text = '(id: 1, name: "Test")'
    res = decode(text, debug=True)
    assert not res.errors

    node = res.node

    print(node)
    assert node.is_record
    assert node.fields["id"].value == 1
    assert node.fields["name"].value == "Test"

    assert_roundtrip(node, '<id:number,name:string>(1,"Test")', True)


def test_decode_positional_record():
    """Validates positional records (val1, val2)."""
    text = '(10, "Alice")'
    expected = '<_0:number,_1:string>(10,"Alice")'
    res = decode(text, debug=True)
    assert not res.errors

    node = res.node
    print(node)

    assert node.is_record
    # Positional records are stored as elements if no schema names are known yet
    # Or in fields if mapped. Assuming generic record -> elements or "0","1" fields logic.

    # Fallback if mapped to index keys
    assert node.fields["_0"].value == 10
    assert node.fields["_1"].value == "Alice"

    assert_roundtrip(node, expected, True)


def test_bare_word_is_a_name():
    """A bare word inside ( ) is a field name with null; in a list it is an
    error (strings are quoted) and is read as the string."""
    res = decode("(color, status)", debug=True)
    assert not res.errors
    assert res.node.dict() == {"color": None, "status": None}

    res = decode("[red]")
    assert res.errors and "quote strings" in res.errors[0].message
    assert res.node.dict() == ["red"]


def test_decode_escaped_quotes():
    """Validates strings containing quotes that must be escaped."""
    # Input: text: "say \"hello\"" -> In-memory value: say "hello"
    # In AKD format it should look like: text: "say \"hello\""
    text = '(text: "say \\"hello\\"")'

    res = decode(text, debug=True)
    assert not res.errors, f"Errors found: {res.errors}"

    node = res.node
    # Verify that the in-memory value is clean (contains inner quotes)
    assert node.fields["text"].value == 'say "hello"'

    # Roundtrip check: expect encoder to add backslashes before quotes
    # <text:string>("say \"hello\"")
    assert_roundtrip(node, '<text:string>("say \\"hello\\"")', True)


def test_decode_escaped_backslashes():
    """Validates strings containing backslashes and quotes mixed together."""
    # Input: path: "C:\\Program Files" -> Value: C:\Program Files
    # In AKD format: path: "C:\\Program Files"
    text = '(path: "C:\\\\Program Files")'

    res = decode(text, debug=True)
    assert not res.errors, f"Errors found: {res.errors}"

    node = res.node
    assert node.fields["path"].value == r"C:\Program Files"

    # Roundtrip check:
    # Encoder must replace \ with \\
    # <path:string>("C:\\Program Files")
    assert_roundtrip(node, '<path:string>("C:\\\\Program Files")', True)


def test_escaped_identifiers_and_values():
    """
    Comprehensive test for:
    1. Escaped Identifiers (backticks for names with spaces/special chars)
    2. Escaped String Values (backslashes for paths/quotes)
    3. Integration of both in a single record
    """

    # Structure:
    # Key: `File Path*` (Escaped ident)
    # Value: "C:\\Program Files" (Escaped string)
    # Key: `is - special?` (Escaped ident)
    # Value: true
    text = '( `File Path*`: "C:\\\\Program Files", `is - special?`: %true )'

    res = decode(text, debug=True)
    assert not res.errors, f"Errors found: {res.errors}"

    node = res.node

    # 1. Verify Names (Identifiers)
    assert "File Path*" in node.fields
    assert "is - special?" in node.fields

    # 2. Verify Values
    assert node.fields["File Path*"].value == r"C:\Program Files"
    assert node.fields["is - special?"].value is True

    # 3. Roundtrip Check
    # Expected output:
    # ( `File Path*`: "C:\\\\Program Files", `is - special?`: true )
    # Note: Encoder will automatically add backticks because names contain spaces/symbols.
    expected = '<`File Path*`:string,`is - special?`:bool>("C:\\\\Program Files",%true)'
    assert_roundtrip(node, expected, True)


def test_deeply_nested_escaped_names():
    """Validates that backticks work in nested schemas and metadata keys."""
    text = """
/* Use backticks for Schema names and Attributes with spaces*/
@`User ID+` <
  // $`attributes*`="32" //
  `Is User?`: bool
  $`Attribute Special*` `ID of the user`: string,
  `is - special?`: bool,
   is_user: bool
>

(
  // $`numbers of ids`=4 //
 $`attr*`=52  `Is User?`: %true,
  `ID of the user`: "ID",
   `is - special?`: %false,
   is_user: %false
)
"""
    expected = '@`User ID+`<///*Use backticks for Schema names and Attributes with spaces*/ $`attributes*`="32"// $`Attribute Special*` `Is User?`:bool,`ID of the user`:string,`is - special?`:bool,is_user:bool>(//$`numbers of ids`=4// $`attr*`=52 %true,"ID",%false,%false)'
    assert_roundtrip(text, expected, True)
