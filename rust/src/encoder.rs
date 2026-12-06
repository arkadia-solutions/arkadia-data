//! JSON value → AK-DATA text.
//!
//! A line-by-line port of the TypeScript / Python encoders, so all three
//! implementations write the same text: one header with field names, then
//! positional records; a value out of header order carries its name
//! (`name:value`), and a value of another type an inline `<type>` tag, so
//! decoding always returns the original JSON, with its key order.

use std::collections::HashMap;
use std::rc::Rc;

use serde_json::Value;

/// How [`encode`](crate::encode) writes AK-DATA.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncodeOptions {
    /// Single-line form without optional spaces (best for prompts).
    pub compact: bool,
    /// Indentation of the readable form (default 2).
    pub indent: usize,
    /// Write `\n`, `\r`, `\t` inside strings as escapes (on in compact form).
    pub escape_new_lines: bool,
    /// Primitive types in headers (`id:number`); off gives `id`.
    pub include_types: bool,
    /// Structural template for model output instead of the data.
    pub prompt_output: bool,
    /// ANSI colours for terminals.
    pub colorize: bool,
    /// Write the header (`<id:number,…>`); off gives only the values / template.
    pub include_schema: bool,
    /// `Some(min)`: write the number of elements of every list with at least
    /// `min` elements as metadata, `[//$size=3// 1,2,3]` — decoders ignore it,
    /// models do not have to count. `None` (default): no sizes.
    pub array_sizes: Option<usize>,
}

impl Default for EncodeOptions {
    fn default() -> Self {
        Self::pretty()
    }
}

impl EncodeOptions {
    /// The compact single-line form (`ak-data-compact`).
    pub fn compact() -> Self {
        EncodeOptions {
            compact: true,
            indent: 2,
            escape_new_lines: true,
            include_types: true,
            prompt_output: false,
            colorize: false,
            include_schema: true,
            array_sizes: None,
        }
    }

    /// The readable form (`ak-data`).
    pub fn pretty() -> Self {
        EncodeOptions {
            compact: false,
            indent: 2,
            escape_new_lines: false,
            include_types: true,
            prompt_output: false,
            colorize: false,
            include_schema: true,
            array_sizes: None,
        }
    }
}

// ---------------------------------------------------------------------------
// Schema and node model built from JSON
// ---------------------------------------------------------------------------

#[derive(Debug)]
pub(crate) enum Sch {
    /// "string", "number", "bool", "null" or "any".
    Prim(&'static str),
    Record(Vec<(String, Rc<Sch>)>),
    List(Rc<Sch>),
}

impl Sch {
    fn is_record(&self) -> bool {
        matches!(self, Sch::Record(_))
    }
    fn is_list(&self) -> bool {
        matches!(self, Sch::List(_))
    }
    fn is_prim(&self) -> bool {
        matches!(self, Sch::Prim(_))
    }
    fn same_kind(&self, other: &Sch) -> bool {
        std::mem::discriminant(self) == std::mem::discriminant(other)
    }
}

struct ENode<'a> {
    schema: Rc<Sch>,
    kind: Kind<'a>,
}

enum Kind<'a> {
    Prim(&'a Value),
    Record {
        fields: Vec<(&'a str, ENode<'a>)>,
        index: HashMap<&'a str, usize>,
    },
    List(Vec<ENode<'a>>),
}

impl<'a> ENode<'a> {
    fn field(&self, name: &str) -> Option<&ENode<'a>> {
        match &self.kind {
            Kind::Record { fields, index } => index.get(name).map(|&i| &fields[i].1),
            _ => None,
        }
    }
    fn key_count(&self) -> usize {
        match &self.kind {
            Kind::Record { fields, .. } => fields.len(),
            _ => 0,
        }
    }
}

/// Numbers as the Python package writes them (`repr` for floats: 199.0, 1e-07).
pub(crate) fn number(n: &serde_json::Number) -> String {
    match n.as_f64() {
        Some(f) if !(n.is_i64() || n.is_u64()) => py_float(f),
        _ => n.to_string(),
    }
}

/// Python's shortest float repr.
pub(crate) fn py_float(f: f64) -> String {
    if !f.is_finite() {
        return "null".to_string();
    }
    if f.fract() == 0.0 && f.abs() < 1e16 {
        return format!("{f:.1}");
    }
    let sci = format!("{:e}", f.abs());
    let (mantissa, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let sign = if f < 0.0 { "-" } else { "" };
    if (-4..16).contains(&exp) {
        let body = if exp >= 0 {
            let int_len = exp as usize + 1;
            let padded = format!("{digits:0<int_len$}");
            let (int, frac) = padded.split_at(int_len);
            format!("{int}.{}", if frac.is_empty() { "0" } else { frac })
        } else {
            format!("0.{}{digits}", "0".repeat((-exp - 1) as usize))
        };
        return format!("{sign}{body}");
    }
    let (first, rest) = digits.split_at(1);
    let m = if rest.is_empty() {
        first.to_string()
    } else {
        format!("{first}.{rest}")
    };
    let esign = if exp < 0 { '-' } else { '+' };
    format!("{sign}{m}e{esign}{:02}", exp.abs())
}

fn prim_type(v: &Value) -> &'static str {
    match v {
        Value::String(_) => "string",
        Value::Bool(_) => "bool",
        Value::Number(_) => "number",
        _ => "null",
    }
}

/// Words a header reads as a type; a field with such a name and no type after
/// it is written in backticks (`any` only in `<[…]>`: `<any>` is a field,
/// `<[any]>` a type).
const TYPE_WORDS: [&str; 7] = ["string", "number", "int", "float", "bool", "null", "binary"];

/// True when a key can be written in a header: every key but the empty one
/// (a record with it is written without a header: ``(``:1)``).
fn header_safe(key: &str) -> bool {
    !key.is_empty()
}

/// Name of the n-th field: an empty key gets its position (as in the other
/// implementations), which makes such records self-describing.
fn field_name(key: &str, position: usize) -> String {
    if key.is_empty() {
        position.to_string()
    } else {
        key.to_string()
    }
}

fn parse(value: &Value) -> ENode<'_> {
    match value {
        Value::Array(items) => {
            if items.is_empty() {
                return ENode {
                    schema: Rc::new(Sch::List(Rc::new(Sch::Prim("any")))),
                    kind: Kind::List(Vec::new()),
                };
            }
            let nodes: Vec<ENode> = items.iter().map(parse).collect();
            let element = element_schema(&nodes);
            ENode {
                schema: Rc::new(Sch::List(element)),
                kind: Kind::List(nodes),
            }
        }
        Value::Object(map) => {
            let mut fields = Vec::with_capacity(map.len());
            let mut index = HashMap::with_capacity(map.len());
            let mut schema_fields = Vec::with_capacity(map.len());
            for (i, (key, raw)) in map.iter().enumerate() {
                let child = parse(raw);
                schema_fields.push((field_name(key, i), child.schema.clone()));
                index.insert(key.as_str(), i);
                fields.push((key.as_str(), child));
            }
            if map.keys().any(|k| !header_safe(k)) {
                // A key a header cannot spell: the record is written by name.
                schema_fields.clear();
            }
            ENode {
                schema: Rc::new(Sch::Record(schema_fields)),
                kind: Kind::Record { fields, index },
            }
        }
        other => ENode {
            schema: Rc::new(Sch::Prim(prim_type(other))),
            kind: Kind::Prim(other),
        },
    }
}

/// The most frequent non-null primitive type (first seen wins ties).
fn common_type<'s>(schemas: impl Iterator<Item = &'s Sch>) -> Option<&'static str> {
    let mut counts: Vec<(&'static str, usize)> = Vec::new();
    for s in schemas {
        if let Sch::Prim(t) = s {
            if *t != "null" {
                match counts.iter_mut().find(|(k, _)| k == t) {
                    Some(entry) => entry.1 += 1,
                    None => counts.push((t, 1)),
                }
            }
        }
    }
    let mut best = None;
    let mut n = 0;
    for (t, c) in counts {
        if c > n {
            best = Some(t);
            n = c;
        }
    }
    best
}

/// The header schema of a list.
///
/// Lists of records get one header with every field of the records, in the
/// order the fields are first seen. Under it a record writes the values that
/// follow the header order positionally and names the others (`name:value`), so
/// every record keeps its own key order and missing fields are simply left out.
/// A list that is mostly not records, or whose records share no field, gets no
/// record header (each record is written with its names).
fn element_schema(items: &[ENode]) -> Rc<Sch> {
    let first = &items[0].schema;
    match first.as_ref() {
        Sch::Prim(t) => {
            if let Some(common) = common_type(items.iter().map(|i| i.schema.as_ref())) {
                if common != *t {
                    return Rc::new(Sch::Prim(common));
                }
            }
            first.clone()
        }
        Sch::List(_) => first.clone(),
        Sch::Record(_) => {
            let records: Vec<&ENode> = items.iter().filter(|i| i.schema.is_record()).collect();
            if records.is_empty() || records.len() * 2 < items.len() {
                return Rc::new(Sch::Prim("any"));
            }
            // name, frequency, first-seen schema (in order of first appearance)
            let mut seen: Vec<(String, usize, Rc<Sch>)> = Vec::new();
            for r in &records {
                if let Kind::Record { fields, .. } = &r.kind {
                    for (name, child) in fields {
                        if !header_safe(name) {
                            continue;
                        }
                        match seen.iter_mut().find(|(n, _, _)| n == name) {
                            Some(entry) => entry.1 += 1,
                            None => seen.push((name.to_string(), 1, child.schema.clone())),
                        }
                    }
                }
            }
            let most = seen.iter().map(|(_, n, _)| *n).max().unwrap_or(0);
            if seen.is_empty() || (records.len() >= 2 && most < 2) {
                // No field shared by two records: a header would only repeat names.
                return Rc::new(Sch::Prim("any"));
            }
            let mut fields = Vec::with_capacity(seen.len());
            for (name, _, schema) in &seen {
                let mut field = schema.clone();
                if let Sch::Prim(t) = field.as_ref() {
                    let common = common_type(
                        records
                            .iter()
                            .filter_map(|r| r.field(name))
                            .map(|n| n.schema.as_ref()),
                    );
                    if let Some(common) = common {
                        if common != *t {
                            field = Rc::new(Sch::Prim(common));
                        }
                    }
                }
                fields.push((name.clone(), field));
            }
            Rc::new(Sch::Record(fields))
        }
    }
}

// ---------------------------------------------------------------------------
// Encoder
// ---------------------------------------------------------------------------

const RESET: &str = "\x1b[0m";
const C_STRING: &str = "\x1b[92m";
const C_NUMBER: &str = "\x1b[94m";
const C_BOOL: &str = "\x1b[95m";
const C_NULL: &str = "\x1b[90m";
const C_TYPE: &str = "\x1b[96m";
const C_KEY: &str = "\x1b[93m";
const C_SCHEMA: &str = "\x1b[91m";

pub(crate) struct Encoder<'o> {
    o: &'o EncodeOptions,
}

/// The value alone (no header) as it is written under `schema`: values in the
/// header's order positionally, the others by name, `<type>` where a value
/// differs from its field.
pub(crate) fn encode_under(value: &Value, schema: &Sch, options: &EncodeOptions) -> String {
    let node = parse(value);
    Encoder { o: options }.value(&node, Some(schema))
}

/// Encodes a JSON value as AK-DATA.
pub fn encode(value: &Value, options: &EncodeOptions) -> String {
    let node = parse(value);
    Encoder { o: options }.root(&node)
}

fn is_open(expected: Option<&Sch>) -> bool {
    match expected {
        None => true,
        Some(Sch::Record(f)) => f.is_empty(),
        Some(Sch::Prim(t)) => *t == "any",
        Some(Sch::List(_)) => false,
    }
}

fn compatible(node: &Sch, expected: Option<&Sch>) -> bool {
    if is_open(expected) {
        return true;
    }
    let expected = expected.unwrap();
    if let (Sch::Prim("null"), Sch::Prim(_)) = (node, expected) {
        return true;
    }
    if !node.same_kind(expected) {
        return false;
    }
    match (node, expected) {
        (Sch::Prim(a), Sch::Prim(b)) => a == b,
        _ => true,
    }
}

fn is_ident(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// A name as written: an identifier as is, anything else in backticks
/// (`\\` and `` \` `` escaped inside); the empty key is ``` `` ```.
fn escape_ident(name: &str) -> String {
    if is_ident(name) {
        name.to_string()
    } else {
        format!("`{}`", name.replace('\\', "\\\\").replace('`', "\\`"))
    }
}

impl Encoder<'_> {
    fn c(&self, text: &str, color: &str) -> String {
        if self.o.colorize {
            format!("{color}{text}{RESET}")
        } else {
            text.to_string()
        }
    }

    fn pad(&self) -> &'static str {
        if self.o.compact {
            ""
        } else {
            " "
        }
    }

    fn sep(&self) -> &'static str {
        if self.o.compact {
            ","
        } else {
            ", "
        }
    }

    fn root(&self, node: &ENode) -> String {
        let mut prefix = String::new();
        let mut s = if self.o.include_schema {
            self.schema(&node.schema).trim().to_string()
        } else {
            String::new()
        };
        if !s.is_empty() && !s.starts_with('<') && !s.starts_with('@') {
            s = format!("<{s}>");
        }
        if !s.is_empty() {
            prefix = if self.o.compact { s } else { s + "\n" };
        }
        let headerless =
            matches!(node.schema.as_ref(), Sch::Record(f) if f.is_empty()) && node.key_count() > 0;
        if node.schema.is_record()
            && !self.o.prompt_output
            && (headerless || !self.fits(node, Some(&node.schema)))
        {
            return self.named(node);
        }
        let data = match &node.kind {
            Kind::List(_) => self.list(node, 0),
            Kind::Prim(v) => self.primitive(v),
            Kind::Record { .. } => self.record(node, 0, None),
        };
        prefix + &data
    }

    // --- headers ---------------------------------------------------------

    fn schema(&self, schema: &Sch) -> String {
        let pad = self.pad();
        match schema {
            Sch::Prim(t) => self.c(&escape_ident(t), C_TYPE),
            Sch::List(element) => {
                if let Sch::Record(fields) = element.as_ref() {
                    format!("<{pad}[{}{pad}]{pad}>", self.schema_fields(fields, true))
                } else {
                    let inner = self.schema(element).trim().to_string();
                    format!("[{}]", self.c(&inner, C_TYPE))
                }
            }
            Sch::Record(fields) => {
                if fields.is_empty() {
                    String::new()
                } else {
                    format!("<{pad}{}{pad}>", self.schema_fields(fields, false))
                }
            }
        }
    }

    fn schema_fields(&self, fields: &[(String, Rc<Sch>)], in_list: bool) -> String {
        let pad = self.pad();
        let parts: Vec<String> = fields
            .iter()
            .map(|(name, field)| {
                let field_type = self.schema(field).trim().to_string();
                let structure = !field.is_prim();
                let explicit = self.o.include_types && !matches!(field.as_ref(), Sch::Prim("any"));
                let typed = !field_type.is_empty() && (structure || explicit);
                // A type word without a type after it goes in backticks, or it
                // would read as the type: <`null`> is a field, <null> a type.
                let type_word = TYPE_WORDS.contains(&name.as_str()) || (in_list && name == "any");
                let shown = if !typed && type_word {
                    format!("`{name}`")
                } else {
                    escape_ident(name)
                };
                let mut s = self.c(&shown, C_KEY);
                if typed {
                    s.push(':');
                    s.push_str(&self.c(&field_type, C_TYPE));
                }
                s
            })
            .collect();
        parts.join(&format!(",{pad}"))
    }

    fn type_label(schema: &Sch) -> String {
        match schema {
            Sch::Prim(t) => escape_ident(t),
            Sch::List(el) => format!("[{}]", Self::type_label(el)),
            Sch::Record(_) => "any".to_string(),
        }
    }

    // --- values ----------------------------------------------------------

    fn primitive(&self, v: &Value) -> String {
        match v {
            Value::String(s) => self.string(s),
            Value::Bool(true) => self.c("%true", C_BOOL),
            Value::Bool(false) => self.c("%false", C_BOOL),
            Value::Number(n) => self.c(&number(n), C_NUMBER),
            _ => self.c("%null", C_NULL),
        }
    }

    fn string(&self, v: &str) -> String {
        let mut out = String::with_capacity(v.len() + 2);
        out.push('"');
        for ch in v.chars() {
            match ch {
                '\\' => out.push_str("\\\\"),
                '"' => out.push_str("\\\""),
                '\n' if self.o.escape_new_lines => out.push_str("\\n"),
                '\r' if self.o.escape_new_lines => out.push_str("\\r"),
                '\t' if self.o.escape_new_lines => out.push_str("\\t"),
                c => out.push(c),
            }
        }
        out.push('"');
        self.c(&out, C_STRING)
    }

    fn fits(&self, node: &ENode, expected: Option<&Sch>) -> bool {
        if is_open(expected) {
            return true;
        }
        let expected = expected.unwrap();
        match &node.kind {
            // Any record can be written under a record header: values in header
            // order are positional, the others carry their name (name:value);
            // missing fields are left out. See `record`.
            Kind::Record { .. } => expected.is_record(),
            Kind::List(_) => expected.is_list(),
            Kind::Prim(_) => true,
        }
    }

    fn tagged(&self, label: &str, value: String) -> String {
        format!("{} {value}", self.c(&format!("<{label}>"), C_SCHEMA))
    }

    fn element_value(&self, el: &ENode, expected: Option<&Sch>) -> String {
        match &el.kind {
            Kind::Prim(v) => {
                let val = self.primitive(v).trim().to_string();
                if compatible(&el.schema, expected) {
                    val
                } else {
                    self.tagged(&Self::type_label(&el.schema), val)
                }
            }
            _ => self.value(el, expected),
        }
    }

    fn named(&self, node: &ENode) -> String {
        let fields = match &node.kind {
            Kind::Record { fields, .. } => fields,
            _ => unreachable!(),
        };
        let items: Vec<String> = fields
            .iter()
            .map(|(key, child)| self.named_slot(key, child, None))
            .collect();
        format!("({})", items.join(self.sep()))
    }

    /// `name:value` in a record (`name: value` in the readable form).
    fn named_slot(&self, key: &str, child: &ENode, expected: Option<&Sch>) -> String {
        let colon = if self.o.compact { ":" } else { ": " };
        format!(
            "{}{colon}{}",
            self.c(&escape_ident(key), C_KEY),
            self.value(child, expected)
        )
    }

    /// `$size=N` metadata of a list (with `array_sizes`), as the Python
    /// encoder wraps it: `//$size=N// ` compact, `// $size=N //` readable.
    fn size_meta(&self, len: usize) -> String {
        match self.o.array_sizes {
            Some(min) if len >= min => {
                if self.o.compact {
                    format!("{} ", self.c(&format!("//$size={len}//"), C_SCHEMA))
                } else {
                    self.c(&format!("// $size={len} //"), C_SCHEMA)
                }
            }
            _ => String::new(),
        }
    }

    fn list_values(&self, node: &ENode, element: Option<&Sch>) -> String {
        let elements = match &node.kind {
            Kind::List(e) => e,
            _ => unreachable!(),
        };
        let items: Vec<String> = elements
            .iter()
            .map(|el| self.element_value(el, element))
            .collect();
        format!(
            "[{}{}]",
            self.size_meta(elements.len()),
            items.join(self.sep())
        )
    }

    fn value(&self, node: &ENode, expected: Option<&Sch>) -> String {
        let open = is_open(expected);
        let any_tag = self.c("<any>", C_SCHEMA) + " ";
        match &node.kind {
            Kind::Record { .. } => {
                if !open && expected.is_some_and(Sch::is_record) {
                    return self.record(node, 0, expected);
                }
                let named = self.named(node);
                if open {
                    named
                } else {
                    any_tag + &named
                }
            }
            Kind::List(elements) => {
                if !open {
                    if let Some(Sch::List(el)) = expected {
                        return self.list_values(node, Some(el));
                    }
                }
                if let Sch::List(element) = node.schema.as_ref() {
                    let element = element.as_ref();
                    if !is_open(Some(element))
                        && elements.iter().all(|e| self.fits(e, Some(element)))
                        && (element.is_record() || !open)
                        && !(element.is_record() && elements.len() < 2)
                    {
                        let mut tag = self.schema(&node.schema).trim().to_string();
                        if !tag.starts_with('<') {
                            tag = format!("<{tag}>");
                        }
                        return format!(
                            "{} {}",
                            self.c(&tag, C_SCHEMA),
                            self.list_values(node, Some(element))
                        );
                    }
                }
                let body = self.list_values(node, None);
                if open {
                    body
                } else {
                    any_tag + &body
                }
            }
            Kind::Prim(v) => {
                let val = self.primitive(v).trim().to_string();
                if compatible(&node.schema, expected) {
                    val
                } else {
                    self.tagged(&Self::type_label(&node.schema), val)
                }
            }
        }
    }

    // --- root list and records ---------------------------------------------

    fn list(&self, node: &ENode, indent: usize) -> String {
        let ind = " ".repeat(indent);
        let child = indent + self.o.indent;
        let element = match node.schema.as_ref() {
            Sch::List(el) => el.clone(),
            _ => unreachable!(),
        };
        if self.o.prompt_output {
            return self.list_prompt(&element, indent);
        }
        let elements = match &node.kind {
            Kind::List(e) => e,
            _ => unreachable!(),
        };
        let meta = self.size_meta(elements.len());
        if self.o.compact {
            let items: Vec<String> = elements
                .iter()
                .map(|el| self.element_value(el, Some(&element)))
                .collect();
            return format!("{ind}[{meta}{}]", items.join(","));
        }
        let mut res = format!("{ind}[\n");
        if !meta.is_empty() {
            res.push_str(&" ".repeat(child));
            res.push_str(&meta);
            res.push('\n');
        }
        let lines: Vec<String> = elements
            .iter()
            .map(|el| " ".repeat(child) + &self.element_value(el, Some(&element)))
            .collect();
        if !lines.is_empty() {
            res.push_str(&lines.join(",\n"));
            res.push('\n');
        }
        res.push_str(&ind);
        res.push(']');
        res
    }

    fn record(&self, node: &ENode, indent: usize, expected: Option<&Sch>) -> String {
        let layout: &Sch = match expected {
            Some(e @ Sch::Record(_)) => e,
            _ => &node.schema,
        };
        let fields = match layout {
            Sch::Record(f) => f,
            _ => unreachable!(),
        };
        if self.o.prompt_output {
            return self.record_prompt(fields, indent);
        }
        let own = match &node.kind {
            Kind::Record { fields, .. } => fields,
            _ => unreachable!(),
        };
        if fields.is_empty() {
            // A record without a header: every value carries its name; ()
            // is an empty object.
            return self.named(node);
        }
        // Values follow the header: one in header order is positional, any
        // other carries its name and positional values continue after it.
        // Absent fields are left out. The keys keep the record's own order.
        let mut cursor = 0;
        let mut parts = Vec::with_capacity(own.len());
        for (key, child) in own {
            let p = if key.is_empty() {
                None
            } else {
                fields.iter().position(|(name, _)| name == key)
            };
            match p {
                Some(p) if p == cursor => parts.push(self.value(child, Some(&fields[p].1))),
                Some(p) => parts.push(self.named_slot(key, child, Some(&fields[p].1))),
                None => parts.push(self.named_slot(key, child, None)),
            }
            if let Some(p) = p {
                cursor = p + 1;
            }
        }
        format!("({})", parts.join(self.sep()))
    }

    // --- prompt-output templates -----------------------------------------------

    fn prompt_value(&self, schema: &Sch, indent: usize) -> String {
        match schema {
            Sch::List(el) => self.list_prompt(el, indent),
            Sch::Record(fields) => self.record_prompt(fields, indent),
            Sch::Prim(_) => self.c("%null", C_NULL),
        }
    }

    fn list_prompt(&self, element: &Sch, indent: usize) -> String {
        let ind = " ".repeat(indent);
        let child = indent + self.o.indent;
        let pad = " ".repeat(child);
        let blueprint = self.prompt_value(element, child).trim().to_string();
        format!(
            "{ind}[\n{pad}{blueprint},\n{pad}... /* repeat pattern for additional items */\n{ind}]"
        )
    }

    fn record_prompt(&self, fields: &[(String, Rc<Sch>)], indent: usize) -> String {
        let base = " ".repeat(indent);
        let child_indent = indent + self.o.indent;
        let child = " ".repeat(child_indent);
        let parts: Vec<String> = if fields.is_empty() {
            vec![self.c("%null", C_NULL)]
        } else {
            fields
                .iter()
                .map(|(name, def)| {
                    let structure = if def.is_prim() {
                        self.c(&Self::type_label(def), C_TYPE)
                    } else {
                        self.prompt_value(def, child_indent).trim().to_string()
                    };
                    format!("{}: {structure}", self.c(&escape_ident(name), C_KEY))
                })
                .collect()
        };
        format!("(\n{child}{}\n{base})", parts.join(&format!(",\n{child}")))
    }
}
