---
name: ak-data-format
description: Read and write AK-DATA (Arkadia Data Format) correctly — the schema-first, positional, lossless JSON format for LLM context. Use whenever input contains AK-DATA (a `<field:type,...>` header followed by `(...)` records, `<[...]>[...]` lists, `name:value` inside `( )`, `%true`/`%null`, `@Type`), when asked to answer "in AK-DATA" or to fill a given header, when converting JSON to AK-DATA or back by hand, when checking or fixing AK-DATA text, or when a compact, typed, structured output is wanted instead of JSON. Needs no installation.
---

# AK-DATA: read and write it exactly

AK-DATA carries exactly the information of JSON. A **header** `<…>` names
every field once, with its type; the **data** after it lists only values, by
position. Decoding always gives back the original JSON, so every character
matters: a value in the wrong position is a value in the wrong field.

```akd
<users:<[id:number,name:string,active:bool]>>([(1,"Ada",%true),(2,"Alan",%false)])
```
```json
{"users":[{"id":1,"name":"Ada","active":true},{"id":2,"name":"Alan","active":false}]}
```

`<users:…>` — the root is a record with one field `users`; `<[…]>` — that
field is a list whose every element is a record `(id, name, active)`.

Full reference with every rule decoded: [reference/spec.md](reference/spec.md).
Fourteen worked examples (AK-DATA ↔ JSON, with questions and answers):
[reference/examples.md](reference/examples.md).

## 1. Syntax

| Write | Meaning |
|---|---|
| `<a:type,b:type>` | header of a record: field `a` is position 0, `b` position 1 |
| `(v1,v2)` | record — values in header order (positional) |
| `(b:3)` / `(1,c:3)` | a value by name; positional values continue after it |
| `(,3)` | empty slot: that field is absent (here: the first one) |
| `(a)` | a name alone: field `a` is `null` |
| `<[a:type,…]>` | header of a list whose every element is that record |
| `[v1,v2]` | list |
| `(key:value,…)` | record without a header: every value with its name |
| `f:<x:number,y:number>` | field holding a nested record |
| `f:<[sku:string,qty:number]>` | field holding a list of records |
| `f:[string]` / `f:[[number]]` | list of values / list of lists |
| `f` (no type) | field of type `any` |
| `<type> value` | value whose type differs from its header: `<string> "12"` |
| `<any> (k:v)` / `<any> […]` | value whose shape differs from its header |
| `%true` `%false` `%null` | the constants; `%null` fits every type (records and lists too) |
| `` `user id` `` | name that is not an identifier (spaces, symbols, leading digit); `` \` `` is a backtick inside |
| `@User<id:number>` then `lead:@User`, `[@User]`, `@User(1)` | named type: declared once, reused |
| `/* … */` `$key=value` `$required` `#tag` `// … //` | metadata for the reader — skipped by the decoder |
| `[//$size=90// (…),(…)…]` | metadata: the list has 90 items (no need to count) |

Types: `string`, `number` (aliases `int`, `float`), `bool`, `null`, `any`,
`binary` (a string). Values: strings always in double quotes with `\"` `\\`
`\n` `\t` `\r` escapes; numbers as in JSON (`-2.5e-3`, `199.0` stays a
float); `%true`, `%false`, `%null`. Whitespace between tokens means nothing.

**The first character decides.** `"` string · digit or `-` number · `%`
constant · `(` record · `[` list · `<` header / override · `@` named type.
Inside `( )` a letter, `_` or a backtick starts a **name** (`name:value`, or
`name` alone = null). A bare word is never a value, and `{ }` does not exist.

A document: `[metadata] [@Type<…> declarations] [<root header>] value`.

## 2. Reading — the procedure

1. **Skip metadata**: `/* … */` (nestable), `// … //` blocks, `$attr=value`,
   `$required`, `#tag` are not data.
2. **Collect named types**: `@Name<…>` declares a header; later `@Name` means
   that header.
3. **Read the root header** `<…>`; it describes the value right after it.
4. **Map positions to names at every level**: inside `( … )` the n-th slot
   belongs to the n-th field of the header that applies here; an empty slot
   (`(,3)`) skips a field; `name:value` sets that field, and the next
   positional values continue after it (`(b:5,32)` under `<a,b,c>` is
   b=5, c=32). For a field
   `f:<…>` the value is a nested `( … )`; for `f:<[…]>` it is `[ ( … ), … ]`
   and every element uses the same inner header.
5. **Overrides win**: `<type> v` gives `v` that type; `<any> (k:v)` is a
   record with its own names (it does not use the header); an inline header
   `<a:number>(1)` describes just that value.
6. **Edge cases**: fewer values than fields → the missing trailing fields are
   absent (not null) — encoders use this for optional fields: under
   `<[id,name,email]>` the record `(2,"Alan")` has no `email`; more values →
   extra fields `_1`, `_2`…; a record with
   no header → fields `_0`, `_1`… unless named; a name the header does not
   have adds that field; the key order of the JSON is the order of the slots.

Nested example — read it field by field:

```akd
<orders:<[id:string,customer:<id:number,name:string>,items:<[sku:string,qty:number]>,total:number]>>([("A1",(7,"Ada"),[("KB-01",2),("MS-02",1)],178.0),("A2",(9,"Alan"),[],0)])
```
```json
{"orders":[{"id":"A1","customer":{"id":7,"name":"Ada"},"items":[{"sku":"KB-01","qty":2},{"sku":"MS-02","qty":1}],"total":178.0},{"id":"A2","customer":{"id":9,"name":"Alan"},"items":[],"total":0}]}
```

When answering a question about AK-DATA data, count records and look up
values by position carefully; when unsure which field a value is, count the
commas at that nesting level against the header. A list that starts with
`//$size=N//` has exactly N items — use that number instead of counting.

## 3. Writing — the procedure

**Step 1. Fix the header before any value.**
- A header was given ("with exactly this header") → copy it character for
  character, including the answer name and field order.
- Otherwise build it from the data you will write:
  - list of objects → `<name:<[f1:type,f2:type,…]>>` (root list: `<[…]>`)
  - one object → `<f1:type,f2:type,…>`
  - nested object field → `f:<…>`; list of objects → `f:<[…]>`;
    list of values → `f:[type]`; list of lists → `f:[[type]]`
  - type per field from its values: text `string`, numbers `number`,
    `true/false` `bool`; a field that is only ever `null` → `null`
    (or `any`); mixed or unknown → `any`
  - names that are not identifiers → backticks: `` `e-mail`:string ``

**Step 2. One record per item, values in header order.**
`[(…),(…)]` for lists, `(…)` for one record; nested records `( … )` and
lists `[ … ]` exactly where the header has them.

**Step 3. Values.**
- Quote every string (`"Kraków"`); escape `"` and `\`; newline as `\n`.
- Numbers bare and plain: `1234.5` — never `"1 234,5 zł"`, `1,234`, `12%`,
  `$5`. Units go into the field name (`price_eur`), not the value.
- Booleans and null are `%true`, `%false`, `%null` — never bare.
- Unknown value → `%null` in its position; a field the item does not have →
  leave its slot empty (`(1,,3)`) or give the next value by name (`(1,c:3)`).
- Empty list → `[]`; empty string → `""`.

**Step 4. Irregular items** (only when needed — they cost tokens):
- one value of another type → `<type> value`, e.g. `<string> "n/a"` in a
  number column;
- an item with a field the header does not have → give it by name in the
  same record: `("writer",temperature:0.4)`;
- truly heterogeneous list → `[(a:1),(b:2)]` (every value with its name).

**Step 5. Metadata where the meaning is not obvious** (optional). Decoders
ignore comments and attributes, models read them. When a value cannot be
understood from the data alone — a status code, a unit, a test record —
add it: `st:number /* 1 new, 2 paid, 4 refunded */`, `amt:number $unit="EUR cents"`,
`(…) #test`. For a long list another model will read, `//$size=N//` right
after `[` saves it counting (`ak-data read data.json -c --sizes=10`). Do not add metadata
when you were given a header to fill exactly.

**Step 6. Check before sending** (see §5).

### Output form

- "AK-DATA only" / "no prose" → output the AK-DATA text alone: no
  introduction, no explanation, no code fence.
- Otherwise put it in a fenced block tagged `akd`.
- Compact (one line, `,` without spaces) when tokens matter — the default for
  answers; readable (spaces, one record per line) when a person reads it.
  Both decode identically.
- Never switch to JSON halfway, never write `{ }`, never wrap the answer in
  an extra object the header does not declare. Names inside `( )` only where
  a value is out of header order.

## 4. Worked answers

Question: *"Top 2 departments by average salary"* with the header
`<result:<[department:string,employees:number,avg_salary:number]>>`:

```akd
<result:<[department:string,employees:number,avg_salary:number]>>([("Research",4,132500),("Engineering",6,118250)])
```

A single object:

```akd
<service:string,status:string,errors:number,healthy:bool>("billing","degraded",7,%false)
```

Nested record and list, with an unknown value:

```akd
<customer:<id:number,name:string,email:string>,orders:<[id:string,items:[string],total:number]>>((7,"Ada",%null),[("A1",["Keyboard","Mouse"],128.5),("A2",[],0)])
```

An item with an extra field — the header lists it, the item gives it by
name; an item without a field leaves it out:

```akd
<[name:string,tools:[string],temperature:number]>[("planner",["search","files"]),("writer",["files"],0.4),(name:"reviewer",temperature:0.2)]
```

Type override in a typed column:

```akd
<[sku:string,stock:number]>[("KB-01",14),("HD-10",<string> "on order"),(<number> 3001,120)]
```

Names with spaces, empty result:

```akd
<no_2fa:<[`user id`:number,`e-mail`:string]>>([])
```

Readable form of the same kind of data (line breaks are free):

```akd
<users:<[id:number, name:string, active:bool]>>
([
  (1, "Ada", %true),
  (2, "Alan", %false)
])
```

## 5. Checklist and common mistakes

Before sending, check every point:

1. The header comes first and is exactly the requested one (name, fields,
   order, types).
2. Every `( … )` has its values in header order — count the slots in each
   record, at each nesting level; a value out of order carries its name.
3. Brackets balance: `<` `>` only in headers and overrides; `( )` records;
   `[ ]` lists. There are no `{ }`.
4. Every string is in double quotes; numbers have no quotes, units or
   separators; constants are `%true`, `%false`, `%null`; no field twice.
5. Every value has its field's type, or states its own (`<string> "n/a"` in a
   number column) — a mismatch is a decode error. `%null` fits every type.
6. Nothing outside the AK-DATA when "only" was asked.

| ✗ wrong | ✓ right | why |
|---|---|---|
| `<result:[a:string]>` | `<result:<[a:string]>>` | a list of records is `<[…]>` inside the field |
| `<[a:string,n:number]>[(Ada,3)]` | `[("Ada",3)]` | strings are quoted — a bare word in `( )` is a field name |
| `(1,"Ada",true)` | `(1,"Ada",%true)` | constants start with `%` |
| `<[id:number]>[("12")]` | `[(12)]` or `[(<string> "12")]` | a value has its field's type, or states its own |
| `("Ada","1 234 zł")` | `("Ada",1234)` | plain numbers |
| `(1,"x")` meant as `{"id":1,"email":"x"}` under `<[id,name,email]>` | `(1,,"x")` or `(1,email:"x")` | skip a field with an empty slot or a name |
| `[{name:"Ada",total:3}]` | `[("Ada",3)]` | `{ }` is not AK-DATA; with a header, write values by position |
| `<"user id":number>` | `` <`user id`:number> `` | names use backticks, not quotes |
| `{"result":[…]}` | `<result:<[…]>>([…])` | do not fall back to JSON |
| ```` ```json ```` + AK-DATA | AK-DATA alone | no fences when "only" is asked |
| `<result:<[a:number]>>[(1)]` | `<result:<[a:number]>>([(1)])` | the root is a record `( … )` holding the list |

The last one is the most frequent error: with a named root field
(`<result:…>`) the data starts with `(` — the root record — and the list
is its first value: `([ … ])`. With a root list header (`<[…]>`) the data
starts directly with `[`.

## 6. Asking another model for AK-DATA

Put the definition once (system prompt or top of the message), then the data,
the question and the header to fill:

```text
AK-DATA (Arkadia Data Format): <a:type,b:type> is a header; (v1,v2) is a record whose values follow the header order.
<[a:type,...]>[(...),(...)] is a list of records sharing that header; headers nest, e.g. items:<[sku:string,qty:number]>.
In ( ), name:value gives a field by name and the next values follow it; (,v) skips a field; <type> before a value overrides its type.
Strings are quoted; numbers as in JSON; constants are %true, %false, %null; /*...*/, $attr, #tag are metadata, not data.
A record with fewer values than its header has only the first fields; //$size=N// before list items is their count.

<data>
…AK-DATA…
</data>

Question: …

Answer in AK-DATA only (no prose, no code fences), with exactly this header and one record per item:
<result:<[country:string,orders:number,revenue:number]>>
```

Parse the reply with a tolerant reader that accepts AK-DATA or JSON and strips
code fences: `akd.loads_any(reply)` (Python `arkadia.data`), `loadsAny(reply)`
(npm `@arkadia/data`), `arkadia_data::loads_any(&reply)` (Rust). Validate a
file with `ak-data read answer.akd -t json` (invalid text: an error with a caret,
exit 1). Text in the old 0.3 form (`{…}`, bare `true`): `ak-data migrate`. Answers in AK-DATA are typically
40–60% fewer output tokens than the same JSON.

## 7. When to use it

- Use for repeated structure (lists of similar objects, tool results, logs,
  tables, nested business records) above a few hundred tokens that a model
  reads.
- Keep JSON for programs and APIs that expect JSON, and for one small
  irregular object (minified JSON is as small).
- Tools, if installed (`ak-data-install` skill): `ak-data read data.json -c`,
  `ak-data read data.akd -t json`, `ak-data diff old.json new.json`,
  `ak-data example --prompt`, `ak-data info`.
