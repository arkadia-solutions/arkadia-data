import { type AttrValue, MetaInfo } from '../models/Meta';
import { Node, type Primitive } from '../models/Node';
import { Schema, SchemaKind } from '../models/Schema';

// --- ANSI Colors Helper ---
class Ansi {
  static RESET = '\x1b[0m';
  static DIM = '\x1b[2m';
  static BOLD = '\x1b[1m';
  static CYAN = '\x1b[36m';
  static YELLOW = '\x1b[33m';
  static GREEN = '\x1b[32m';
  static RED = '\x1b[31m';
  static MAGENTA = '\x1b[35m';
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape codes start with ESC
const ANSI_RE = /\x1b\[[0-9;]*m/g;

// --- Error/Warning Data Structures ---

export class DecodeError {
  message: string;
  position: number;
  context: string = '';
  schema: Schema | null = null;
  node: Node | null = null;

  constructor(
    message: string,
    position: number,
    schema: Schema | null = null,
    node: Node | null = null,
  ) {
    this.message = message;
    this.position = position;
    this.schema = schema;
    this.node = node;
  }

  toString(): string {
    return `[DecodeError] ${this.message} (at pos ${this.position})`;
  }
}

export class DecodeWarning {
  message: string;
  position: number;
  schema: Schema | null;
  node: Node | null;

  constructor(
    message: string,
    position: number,
    schema: Schema | null = null,
    node: Node | null = null,
  ) {
    this.message = message;
    this.position = position;
    this.schema = schema;
    this.node = node;
  }

  toString(): string {
    return `[DecodeWarn] ${this.message} (at pos ${this.position})`;
  }
}

export interface DecodeResult {
  node: Node;
  schema: Schema | null;
  errors: DecodeError[];
  warnings: DecodeWarning[];
}

// --- DECODER CLASS ---

export class Decoder {
  private static PRIMITIVES = new Set([
    'string',
    'bool',
    'number',
    'null',
    'int',
    'float',
    'binary',
  ]);
  private static PRIMITIVES_MAPPING: Record<string, string> = {
    string: 'string',
    bool: 'bool',
    number: 'number',
    null: 'null',
    int: 'number',
    float: 'number',
    binary: 'binary',
  };
  private static MAX_ERRORS = 50;

  /** The text being decoded (ANSI codes removed when asked). */
  public readonly text: string;
  private debug: boolean;
  /** The root header, and where the root value starts and ends in `text`. */
  public rootSchema: Schema | null = null;
  public valueSpan: [number, number] = [0, 0];

  // Cursor State
  private i: number = 0;
  private line: number = 0;
  private col: number = 0;

  // Context State
  private pendingMeta: MetaInfo = new MetaInfo();

  // Hierarchy State
  private nodeStack: Node[] = [];
  private schemaStack: Schema[] = [];
  private errors: DecodeError[] = [];
  private warnings: DecodeWarning[] = [];
  private namedSchemas: Map<string, Schema> = new Map();

  constructor(
    text: string,
    schema: string = '',
    removeAnsiColors: boolean = false,
    debug: boolean = false,
  ) {
    let cleanText = schema + text;
    if (removeAnsiColors) {
      cleanText = cleanText.replace(ANSI_RE, '');
    }
    this.text = cleanText;
    this.debug = debug;
  }

  // =========================================================
  // ENTRY
  // =========================================================

  public decode(): DecodeResult {
    this._dbg('decode() start');
    this.parseMeta();

    let rootSchemaContext: Schema | null = null;

    // 1. Schema Processing Loop
    while (!this.eof()) {
      const ch = this.peek();

      // Inline Definition <x:int>
      if (ch === '<') {
        rootSchemaContext = this.parseSchemaBody();
        this.parseMeta();

        // Check lookahead for data start
        const next = this.peek();
        if (next === '(' || next === '{' || next === '[') break; // '{': 0.3, reported
        continue;
      }

      // Named Schema @Name
      if (ch === '@') {
        const schema = this.parseSchemaAtRef();
        this.parseMeta();

        const next = this.peek();
        if (next === '@' || next === '<') continue;

        rootSchemaContext = schema;
        break;
      }
      break;
    }

    // 2. Push Context
    if (rootSchemaContext) {
      this.pushSchema(rootSchemaContext);
    }

    // 3. Parse Root Node
    this.rootSchema = rootSchemaContext;
    this.parseMeta();
    const valueStart = this.i;
    let rootNode: Node;
    if (this.eof()) {
      rootNode = this.createNode(null);
    } else {
      rootNode = this.parseNode();
    }
    this.valueSpan = [valueStart, this.i];

    // 4. Cleanup Context
    if (rootSchemaContext) {
      this.popSchema();
      // Link schema if node ended up generic
      if (!rootNode.schema || rootNode.schema.isAny) {
        rootNode.schema = rootSchemaContext;
      }
    } else {
      rootSchemaContext = rootNode.schema;
    }

    // Final prefix scan
    this.parseMeta();
    this.applyMeta(rootNode);

    this.popNode(); // Just in case
    this._dbg('decode() end');

    return {
      node: rootNode,
      schema: rootSchemaContext,
      errors: this.errors,
      warnings: this.warnings,
    };
  }

  // =========================================================
  // SCHEMA DEFINITION PARSING
  // =========================================================

  private parseSchemaAtRef(): Schema {
    this.advance(1); // @
    const typeName = this.parseIdent();
    this.skipWhitespace();

    if (this.peek() === '<') {
      if (this.debug) this._dbg(`defining type ${typeName}`);
      const schema = this.parseSchemaBody(typeName);
      if (schema.isAny) schema.kind = SchemaKind.RECORD;
      this.namedSchemas.set(typeName, schema);
      return schema;
    }

    if (this.debug) this._dbg(`referencing type ${typeName}`);
    if (this.namedSchemas.has(typeName)) {
      return this.namedSchemas.get(typeName)!;
    }

    return new Schema(SchemaKind.RECORD, { typeName });
  }

  private parseSchemaBody(typeName: string = ''): Schema {
    const typeNamePrefix = typeName ? `@${typeName}` : '';
    if (this.debug) this._dbg(`START parse_schema_body '<' ${typeNamePrefix}`);

    if (!this.expect('<')) {
      const s = this.createSchema(SchemaKind.ANY, typeName);
      this.popSchema();
      return s;
    }

    const schema = this.createSchema(SchemaKind.RECORD, typeName);
    this.parseSchemaBodyContent(schema, '>');
    this.popSchema();

    if (this.debug) this._dbg(`END parse_schema_body '>' ${typeNamePrefix}`);
    return schema;
  }

  private parseSchemaBodyContent(schema: Schema, endChar: string) {
    // Python style: iterate and parse meta into schema inside the loop
    let fieldSchema: Schema | null = null;

    while (!this.eof()) {
      this.parseMeta(schema); // Passes schema, so blocks /.../ apply to schema

      const ch = this.peek();
      if (ch === endChar) {
        this.advance(1);
        break;
      }

      // LIST Schema: < [ ... ] >
      if (ch === '[') {
        this.advance(1);
        this._dbg('LIST schema begin');
        schema.kind = SchemaKind.LIST;
        schema.clearFields(); // Python: schema._fields_list = []

        this.applyMeta(schema); // Apply any pending meta

        const elementSchema = new Schema(SchemaKind.ANY);
        this.parseSchemaBodyContent(elementSchema, ']');
        schema.element = elementSchema;

        this.parseMeta(schema);
        if (this.peek() === endChar) this.advance(1);
        this.applyMeta(schema);
        return;
      }

      if (ch === '<' && endChar === ']') {
        // Nested header inside a list type: [<[id:number]>]
        const inner = this.parseSchemaBody();
        schema.kind = inner.kind;
        schema.typeName = inner.typeName;
        schema.element = inner.element;
        schema.clearFields();
        for (const f of inner.fields) schema.addField(f);
        continue;
      }

      if (ch === ',') {
        this.applyMeta(fieldSchema || schema);
        this.advance(1);
        continue;
      }

      // A field name, or a type name (`null` in backticks: a name).
      const quoted = this.peek() === '`';
      const name = this.parseIdent();
      if (!name) {
        this.addError('Expected identifier');
        this.advance(1);
        continue;
      }

      this.skipWhitespace();

      // Detect Primitive List Definition [ int ]
      if (!quoted && Decoder.PRIMITIVES.has(name) && this.peek() !== ':') {
        schema.kind = SchemaKind.PRIMITIVE;
        schema.typeName = Decoder.PRIMITIVES_MAPPING[name];
        continue;
      }
      if (!quoted && name === 'any' && endChar === ']' && this.peek() !== ':') {
        // [any]: elements of any type
        schema.kind = SchemaKind.PRIMITIVE;
        schema.typeName = 'any';
        continue;
      }

      if (this.peek() === ':') {
        this.advance(1);
        fieldSchema = this.parseSchemaType();
      } else {
        fieldSchema = new Schema(SchemaKind.PRIMITIVE, { typeName: 'any' });
      }

      // A named type (@User) is shared: each field using it gets its own copy,
      // so naming this field does not rename the others.
      if ([...this.namedSchemas.values()].includes(fieldSchema)) {
        fieldSchema = Decoder.fork(fieldSchema);
      }
      fieldSchema.name = name;
      this.applyMeta(fieldSchema);

      // Trailing comments handling
      this.parseMeta(schema);
      this.applyMeta(fieldSchema || schema);

      schema.addField(fieldSchema);
    }
    this.applyMeta(fieldSchema || schema);
  }

  private parseSchemaType(): Schema {
    this.parseMeta(this.currentSchema);
    const ch = this.peek();

    if (ch === '[') {
      this.advance(1);
      const lst = new Schema(SchemaKind.LIST);
      this.applyMeta(lst);
      lst.element = this.parseSchemaType();
      this.expect(']');
      return lst;
    }

    if (ch === '@') {
      this.advance(1);
      const name = this.parseIdent();
      this.parseMeta(this.currentSchema);

      if (this.peek() === '<') {
        if (this.debug) this._dbg(`Inline definition for @${name}`);
        const s = this.parseSchemaBody(name);
        if (s.isAny) s.kind = SchemaKind.RECORD;
        this.namedSchemas.set(name, s);
        return s;
      }
      if (this.namedSchemas.has(name)) return this.namedSchemas.get(name)!;
      return new Schema(SchemaKind.RECORD, { typeName: name });
    }

    if (ch === '<') {
      return this.parseSchemaBody();
    }

    const name = this.parseIdent();
    if (Decoder.PRIMITIVES.has(name)) {
      const s = new Schema(SchemaKind.PRIMITIVE, { typeName: Decoder.PRIMITIVES_MAPPING[name] });
      this.applyMeta(s);
      return s;
    }
    if (name === 'any') {
      const s = new Schema(SchemaKind.PRIMITIVE, { typeName: 'any' });
      this.applyMeta(s);
      return s;
    }
    if (this.namedSchemas.has(name)) return this.namedSchemas.get(name)!;
    if (!name) return new Schema(SchemaKind.ANY);

    return new Schema(SchemaKind.RECORD, { typeName: name });
  }

  // =========================================================
  // NODE DISPATCHER
  // =========================================================

  private parseNode(_parent: Node | null = null): Node {
    this.parseMeta(this.currentNode);

    if (this.eof()) {
      this.addError('Unexpected EOF while expecting a node');
      return this.createNode(null);
    }

    const ch = this.peek();
    const start = this.i;
    let node: Node;

    if (ch === '@') node = this.parseNodeWithSchemaRef();
    else if (ch === '<') node = this.parseNodeWithInlineSchema();
    else if (ch === '[') node = this.parseList();
    else if (ch === '(') node = this.parseRecord(')');
    else if (ch === '{') {
      // 0.3 named record: reported, still read (the same as ( ) with names).
      this.addError("'{' is not part of AK-DATA: write a record with names as (key:value)");
      node = this.parseRecord('}');
    } else if (ch === '%') node = this.parseConstant();
    else if (ch === '"') {
      this._dbg('Dispatch: String');
      node = this.parseString();
    } else if ((ch && /\d/.test(ch)) || ch === '-') {
      this._dbg('Dispatch: Number');
      node = this.parseNumber();
    } else if (ch && /[a-zA-Z_`]/.test(ch)) {
      this._dbg('Dispatch: RawString/Ident');
      node = this.parseRawString();
    } else {
      this.addError(`Unexpected character '${ch}'`);
      this.advance(1);
      node = this.createNode(null);
    }

    // Where the value starts, and whether it states its own type (<type>
    // value, @Type value): used by the type check.
    this.spans.set(node, { start, end: this.i, typed: ch === '<' || ch === '@' });
    this.applyMeta(node);
    return node;
  }

  // --- type check -----------------------------------------------------------

  private spans = new WeakMap<Node, { start: number; end: number; typed: boolean }>();
  private path: string[] = []; // where the parser is (a.b[2]): for messages

  private pathText(): string {
    let out = '';
    for (const seg of this.path) out += seg.startsWith('[') || !out ? seg : `.${seg}`;
    return out || 'the value';
  }

  /** The type a header declares, or null when it declares none (any). */
  private static expectedLabel(schema: Schema | null | undefined): string | null {
    if (!schema || schema.kind === SchemaKind.ANY) return null;
    if (schema.kind === SchemaKind.PRIMITIVE) {
      const t = schema.typeName || 'any';
      return t === 'any' ? null : t;
    }
    if (schema.kind === SchemaKind.RECORD) return 'record';
    if (schema.kind === SchemaKind.LIST) return 'list';
    return null;
  }

  /**
   * A value must have the type its header declares. %null fits every type; a
   * value with its own type (<string> "12", <any> (…), @Type(…)) is not
   * checked; binary takes a string. A mismatch is an error; the value is kept
   * as written.
   */
  private checkType(expected: Schema | null | undefined, node: Node): void {
    const span = this.spans.get(node);
    if (span?.typed) return;
    const want = Decoder.expectedLabel(expected);
    if (want === null) return;
    const got = node.schema;
    let what: string;
    if (got.kind === SchemaKind.PRIMITIVE) {
      const have = got.typeName || 'any';
      if (have === 'null' || have === 'any') return;
      if (have === want || (want === 'binary' && have === 'string')) return;
      let raw = span ? this.text.slice(span.start, span.end).trim() : '';
      if ([...raw].length > 24) raw = `${[...raw].slice(0, 23).join('')}…`;
      what = `${have} ${raw}`;
    } else if (got.kind === SchemaKind.RECORD) {
      if (want === 'record') return;
      what = 'a record';
    } else if (got.kind === SchemaKind.LIST) {
      if (want === 'list') return;
      what = 'a list';
    } else return;
    this.addError(
      `Type mismatch at ${this.pathText()}: header says ${want}, value is ${what}`,
      span?.start,
    );
  }

  private parseNodeWithSchemaRef(): Node {
    this._dbg('Start Node with Ref (@)');
    const schema = this.parseSchemaAtRef();
    this.pushSchema(schema);
    const node = this.parseNode();
    this.popSchema();
    node.schema = schema;
    return node;
  }

  private static isBareAny(schema: Schema): boolean {
    if (!schema.isRecord || schema.fields.length !== 1) return false;
    const f = schema.fields[0];
    return f.name === 'any' && f.isPrimitive && f.typeName === 'any';
  }

  /**
   * A shallow copy of a schema that is about to be pushed for one value.
   * Header schemas are shared by every element of a list, and parsing a value
   * refines the schema on the stack in place (type inference), so each value
   * gets its own copy: one element's shape no longer leaks into the next.
   */
  private static fork(schema: Schema): Schema {
    const own = new Schema(schema.kind, {
      typeName: schema.typeName,
      name: schema.name,
      element: schema.element || undefined,
      key: schema.key || undefined,
      value: schema.value || undefined,
      comments: [...(schema.comments || [])],
      attr: { ...(schema.attr || {}) },
      tags: [...(schema.tags || [])],
      required: schema.required,
    });
    for (const f of schema.fields) own.addField(f);
    return own;
  }

  private parseNodeWithInlineSchema(): Node {
    this._dbg('Start Node with Inline (<)');
    const schema = this.parseSchemaBody();
    // "<any> (...)" / "<any> [...]": the value describes itself.
    if (Decoder.isBareAny(schema)) {
      this.skipWhitespace();
      const ch = this.peek();
      if (ch === '(' || ch === '{' || ch === '[') {
        this.pushSchema(new Schema(SchemaKind.ANY));
        const n = this.parseNode();
        this.popSchema();
        return n;
      }
    }
    this.pushSchema(schema);
    const node = this.parseNode();
    this.popSchema();
    node.schema = schema;
    return node;
  }

  // =========================================================
  // STRUCTURE PARSERS
  // =========================================================

  private parseList(): Node {
    this._dbg('Start LIST [');
    this.advance(1); // [

    const node = this.createNode();
    node.elements = [];

    if (node.schema.kind !== SchemaKind.LIST) {
      node.schema.kind = SchemaKind.LIST;
      node.schema.typeName = 'list';
      node.schema.element = new Schema(SchemaKind.ANY);
    }

    const parentSchema = node.schema;
    let childSchema = new Schema(SchemaKind.ANY);
    if (parentSchema?.isList && parentSchema.element) {
      childSchema = parentSchema.element;
    }

    let childNode: Node | null = null;

    while (true) {
      this.parseMeta(node); // Passes node, so blocks /.../ apply to list
      this.pushSchema(Decoder.fork(childSchema));

      if (this.eof()) {
        this.addError('Unexpected EOF: List not closed');
        break;
      }

      if (this.peek() === ']') {
        this.applyMeta(childNode || node);
        this.advance(1);
        break;
      }
      if (this.peek() === ',') {
        this.applyMeta(childNode || node);
        this.advance(1);
        continue;
      }

      this.path.push(`[${node.elements.length}]`);
      childNode = this.parseNode(node);
      this.checkType(childSchema, childNode);
      this.path.pop();
      node.elements.push(childNode);

      if (parentSchema.element?.isAny && childNode.schema) {
        parentSchema.element = childNode.schema;
      }

      this.applyMeta(childNode || node);
      this.popNode();
      this.popSchema();
    }
    this.popSchema();
    this._dbg('End LIST ]');
    return node;
  }

  private static isNameStart(ch: string | null): boolean {
    return ch !== null && /[a-zA-Z_`]/.test(ch);
  }

  /**
   * Parses a record ( … ): slots separated by commas. A slot is
   *
   *   value        the next field of the header (positional)
   *   name:value   the field `name`; positional values continue after it
   *   name         the field `name` with null
   *   (nothing)    an empty slot: that field is absent — (,3) skips one
   *
   * A slot starts with a name when its first character is a letter, _ or a
   * backtick; a value never does (strings are quoted, constants are %true,
   * %false, %null). Fields beyond the header are named _N (N = position).
   */
  private parseRecord(close: string = ')'): Node {
    this._dbg('Start RECORD (');
    this.advance(1); // ( (or { of 0.3)

    const node = this.createNode();
    node.fields = Object.create(null);
    if (node.schema.kind !== SchemaKind.RECORD) {
      node.schema.kind = SchemaKind.RECORD;
      node.schema.typeName = 'any';
    }

    // Header fields, frozen before inferred ones are added.
    const predefined = node.schema.fields ? [...node.schema.fields] : [];
    const positions = new Map<string, number>();
    predefined.forEach((f, i) => {
      if (!positions.has(f.name)) positions.set(f.name, i);
    });
    let cursor = 0; // the header field the next positional value belongs to
    let filled = false; // the current slot already has its value
    let valNode: Node | null = null;
    let closed = false;

    while (!this.eof()) {
      this.parseMeta(node);
      const ch = this.peek();

      if (ch === close) {
        this.applyMeta(valNode || node);
        this.advance(1);
        closed = true;
        break;
      }
      if (ch === ',') {
        this.applyMeta(valNode || node);
        this.advance(1);
        if (!filled) cursor++; // an empty slot: that field is absent
        filled = false;
        continue;
      }
      if (ch === null) break;

      if (filled) this.addError(`Expected ',' or '${close}' after a value`);

      // 1. The slot: a name (name:value / name) or a value
      const slotStart = this.i;
      let name: string | null = null;
      let constant = false;
      let word = '';
      if (Decoder.isNameStart(ch)) {
        const backtick = ch === '`';
        word = this.parseIdent();
        this.skipWhitespace();
        const after = this.peek();
        if (after === ':') {
          this.advance(1);
          name = word;
        } else if (!backtick && word in Decoder.CONSTANTS) {
          this.addError(
            `'${word}' is a name, not a value: write the constant as %${word}`,
            slotStart,
          );
          constant = true;
        } else if (
          after === ',' ||
          after === close ||
          after === null ||
          after === '$' ||
          after === '#' ||
          (after === '/' && (this.peekNext() === '*' || this.peekNext() === '/'))
        ) {
          name = word;
          constant = true; // name alone: null
        } else {
          this.addError(`Expected ':' after the name '${word}'`, slotStart);
          name = word;
        }
      }

      // 2. The field it fills
      let p: number | undefined;
      let key: string;
      let nextCursor: number;
      if (name !== null) {
        p = name !== '' ? positions.get(name) : undefined;
        key = name;
        nextCursor = p !== undefined ? p + 1 : cursor;
      } else {
        p = cursor < predefined.length ? cursor : undefined;
        key = p !== undefined ? predefined[p].name : `_${cursor}`;
        nextCursor = cursor + 1;
      }
      const fieldSchema = p !== undefined ? predefined[p] : new Schema(SchemaKind.ANY);

      if (key in node.fields) this.addError(`Field '${key}' is given twice`, slotStart);

      // 3. The value
      const pushed = Decoder.fork(fieldSchema);
      this.pushSchema(pushed);
      this.path.push(key);
      if (constant) {
        valNode = this.constantNode(name !== null ? null : Decoder.CONSTANTS[word]);
      } else {
        valNode = this.parseNode();
        if (p !== undefined) this.checkType(predefined[p], valNode);
      }
      this.path.pop();

      // 4. Schema bookkeeping
      if (p !== undefined) {
        const existing = node.schema.getField(key);
        if (valNode.schema === pushed) {
          // The value refined its (copied) field schema, e.g. [any] -> [string].
          node.schema.replaceField(pushed);
        } else if (
          existing?.isAny &&
          !valNode.schema.isAny &&
          !(valNode.schema.isPrimitive && valNode.schema.typeName === 'null')
        ) {
          // <ab>(ab:[…]): a field without a type takes the value's.
          valNode.schema.name = key;
          node.schema.replaceField(valNode.schema);
        }
      } else if (key !== '' && !node.schema.getField(key)) {
        // A field the header does not have: add it, inferred.
        const inferred = new Schema(valNode.schema.kind, {
          typeName: valNode.schema.typeName || 'any',
        });
        inferred.name = key;
        node.schema.addField(inferred);
      }

      node.fields[key] = valNode;
      this.applyMeta(valNode || node);
      this.popNode();
      this.popSchema();
      cursor = nextCursor;
      filled = true;
    }
    if (!closed) this.addError(`Unexpected EOF: Record not closed, expected '${close}'`);
    this._dbg('End RECORD )');
    return node;
  }

  // =========================================================
  // PREFIX & META PARSING
  // =========================================================

  private parseMeta(obj: Node | Schema | null = null): void {
    while (!this.eof()) {
      this.skipWhitespace();
      const ch = this.peek();
      const nextCh = this.peekNext();

      if (ch === '/' && nextCh === '*') {
        this.pendingMeta.comments.push(this.parseCommentBlock());
        continue;
      }

      if (ch === '/' && nextCh === '/') {
        this.parseMetaBlock(obj);
        continue;
      }

      if (ch === '$' || ch === '#' || ch === '!') {
        this.parseModifierInline();
        continue;
      }
      break;
    }
  }

  private parseCommentBlock(): string {
    this._dbg('START block comment');
    this.advance(2);
    let nesting = 1;
    const content: string[] = [];

    while (!this.eof() && nesting > 0) {
      const ch = this.text[this.i];

      if (ch === '\\') {
        this.advance(1);
        if (!this.eof()) content.push(this.text[this.i]);
        this.advance(1);
        continue;
      }

      if (ch === '/' && this.peekNext() === '*') {
        nesting++;
        this.advance(2);
        content.push('/*');
        continue;
      }
      if (ch === '*' && this.peekNext() === '/') {
        nesting--;
        this.advance(2);
        if (nesting > 0) content.push('*/');
        continue;
      }

      content.push(ch);
      this.advance(1);
    }

    if (nesting > 0) this.addError('Unterminated comment');
    return content.join('').trim();
  }

  private parseModifierInline(): void {
    const ch = this.peek();
    if (ch === '$') this.parseMetaAttribute(this.pendingMeta);
    else if (ch === '#') this.parseMetaTag(this.pendingMeta);
    else this.advance(1);
  }

  private parseMetaBlock(obj: Node | Schema | null = null): MetaInfo {
    const meta = new MetaInfo();

    if (!(this.peek() === '/' && this.peekNext() === '/')) {
      this.addError("Expected '//' to start meta block");
      return meta;
    }
    this.advance(2); // consume //
    this._dbg('START meta header //...//');

    while (!this.eof()) {
      this.skipWhitespace();
      const ch = this.peek();
      const nextCh = this.peekNext();

      if (ch === '/' && nextCh === '*') {
        meta.comments.push(this.parseCommentBlock());
        continue;
      }

      if (ch === '/' && nextCh === '/') {
        this.advance(2);
        break;
      }

      if (ch === '$') {
        this.parseMetaAttribute(meta);
        continue;
      }
      if (ch === '#') {
        this.parseMetaTag(meta);
        continue;
      }

      // Implicit Attribute (Legacy support: key=value without $)
      if (/[a-zA-Z0-9_`]/.test(ch || '')) {
        const start = this.i;
        const key = this.parseIdent();
        // A digit cannot start a name: skip it (an unclosed // block would loop).
        if (this.i === start) {
          this.addError(`Unexpected token in meta block: ${ch}`);
          this.advance(1);
          continue;
        }
        let val: Primitive = true;

        this.skipWhitespace();
        if (this.peek() === '=') {
          this.advance(1);
          val = this.parsePrimitiveValue();
        }
        this.addWarning(`Implicit attribute '${key}'. Use '$${key}' instead.`);

        Object.defineProperty(meta.attr, key, {
          value: val,
          enumerable: true,
          configurable: true,
          writable: true,
        });
        continue;
      }

      this.addError(`Unexpected token in meta block: ${ch}`);
      this.advance(1);
    }

    if (obj) {
      obj.applyMeta(meta);
    } else {
      this.addWarning(`There is no parent to add the meta block '${meta}'`);
      this.pendingMeta.applyMeta(meta);
    }

    this._dbg('END meta header');
    return meta;
  }

  private parseMetaAttribute(meta: MetaInfo): void {
    this.advance(1); // $
    const key = this.parseIdent();
    let val: AttrValue = true;
    this.skipWhitespace();
    if (this.peek() === '=') {
      this.advance(1);
      this.skipWhitespace();
      const ch = this.peek();
      if (ch === '<' || ch === '[' || ch === '(' || ch === '@') {
        val = this.parseStructuredAttribute();
      } else {
        val = this.parsePrimitiveValue();
      }
    }
    if (key === 'required') {
      meta.required = true;
      this._dbg('Meta Flag: $required');
    } else {
      Object.defineProperty(meta.attr, key, {
        value: val,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    if (this.debug) this._dbg(`Meta Attr: $${key}=${val}`);
  }

  /** A structured attribute value (`$changes=[…]`), read with its own decoder. */
  private parseStructuredAttribute(): AttrValue {
    const start = this.i;
    this.skipValue();
    const result = new Decoder(this.text.slice(start, this.i)).decode();
    if (result.errors.length) this.addError(`Invalid attribute value: ${result.errors[0]}`);
    return result.node ? (result.node.dict() as AttrValue) : null;
  }

  /** Skips `<header> value`, `@Type value`, a bracketed group or a primitive. */
  private skipValue(): void {
    this.skipWhitespace();
    const ch = this.peek();
    if (ch === '<') {
      this.skipGroup();
      this.skipValue();
    } else if (ch === '@') {
      this.advance(1);
      this.parseIdent();
      this.skipWhitespace();
      if (this.peek() === '<') this.skipGroup();
      this.skipValue();
    } else if (ch === '[' || ch === '(') {
      this.skipGroup();
    } else if (ch !== null && ch !== undefined) {
      this.parsePrimitiveValue();
    }
  }

  /** Skips a balanced group; strings, `names` and comments inside are skipped whole. */
  private skipGroup(): void {
    let depth = 0;
    while (!this.eof()) {
      const ch = this.text[this.i];
      if (ch === '"') {
        this.readQuotedString();
        continue;
      }
      if (ch === '`') {
        this.parseIdent();
        continue;
      }
      if (ch === '/' && this.peekNext() === '*') {
        this.parseCommentBlock();
        continue;
      }
      if ('<[('.includes(ch)) depth++;
      else if ('>])'.includes(ch)) {
        depth--;
        if (depth <= 0) {
          this.advance(1);
          return;
        }
      }
      this.advance(1);
    }
    this.addError('Unterminated attribute value');
  }

  private parseMetaTag(meta: MetaInfo): void {
    this.advance(1); // #
    const tag = this.parseIdent();
    meta.tags.push(tag);
    if (this.debug) this._dbg(`Meta Tag: #${tag}`);
  }

  // =========================================================
  // HELPERS & LOW-LEVEL PARSERS
  // =========================================================

  /**
   * Parses an identifier.
   * Supports:
   * 1. Escaped identifiers: `Any characters here`
   * 2. Standard identifiers: [a-zA-Z_][a-zA-Z0-9_]*
   */
  private parseIdent(): string {
    this.skipWhitespace();
    if (this.eof()) return '';

    // 1. Escaped identifier logic (Backticks)
    if (this.text[this.i] === '`') {
      this.advance(1); // Skip opening backtick
      let ident = '';

      while (!this.eof()) {
        const ch = this.text[this.i];
        const next = this.peekNext();
        if (ch === '\\' && (next === '`' || next === '\\')) {
          // \` and \\ inside backticks: a name with a backtick.
          ident += next;
          this.advance(2);
          continue;
        }
        if (ch === '`') {
          this.advance(1); // Skip closing backtick
          return ident;
        }
        ident += ch;
        this.advance(1);
      }
      // If EOF is reached without closing backtick, return partial
      this.addError("Unterminated name: expected '`'");
      return ident;
    }

    // 2. Standard identifier logic
    const startIdx = this.i;
    const firstChar = this.text[this.i];

    // Standard names must start with a letter or underscore
    if (!/[a-zA-Z_]/.test(firstChar)) {
      return '';
    }

    this.advance(1);

    // Consume alphanumeric characters and underscores
    while (!this.eof()) {
      const ch = this.text[this.i];
      if (/[a-zA-Z0-9_]/.test(ch)) {
        this.advance(1);
      } else {
        break;
      }
    }

    return this.text.substring(startIdx, this.i);
  }

  private parseString(): Node {
    const val = this.readQuotedString();
    return this.createNode(val);
  }

  private parseNumber(): Node {
    const val = this.readNumber();
    return this.createNode(val);
  }

  // Constants: the only bare values. A bare word is a name (inside ( )).
  private static CONSTANTS: Record<string, Primitive> = Object.assign(Object.create(null), {
    true: true,
    false: false,
    null: null,
  });

  /** Reads %true, %false or %null (the cursor is on '%'). */
  private readConstant(): Primitive {
    const start = this.i;
    this.advance(1); // %
    const word = this.parseIdent();
    if (word in Decoder.CONSTANTS) return Decoder.CONSTANTS[word];
    this.addError(`Unknown constant '%${word}': use %true, %false or %null`, start);
    return null;
  }

  /** A node for a constant; %null is null under every type. */
  private constantNode(value: Primitive): Node {
    return value === null ? this.nullNode() : this.createNode(value);
  }

  /** A null value: never takes the record / list shape of its header. */
  private nullNode(): Node {
    const node = new Node(new Schema(SchemaKind.PRIMITIVE, { typeName: 'null' }), {
      value: null,
    });
    this.applyMeta(node);
    this.pushNode(node);
    return node;
  }

  private parseConstant(): Node {
    return this.constantNode(this.readConstant());
  }

  /**
   * A bare word where a value is expected (a list element, the root value, the
   * value after name:). Not AK-DATA: reported, then read the 0.3 way (true /
   * false / null as constants, other words as strings).
   */
  private parseRawString(): Node {
    const start = this.i;
    const backtick = this.peek() === '`';
    const raw = this.parseIdent();
    if (!backtick && raw in Decoder.CONSTANTS) {
      this.addError(`'${raw}' is a name, not a value: write the constant as %${raw}`, start);
      return this.constantNode(Decoder.CONSTANTS[raw]);
    }
    if (backtick) {
      this.addError(
        `Name '${raw}' is not a value: names are written inside ( ) as name:value`,
        start,
      );
    } else {
      this.addError(`Bare word '${raw}' is not a value: quote strings ("${raw}")`, start);
    }
    return this.createNode(raw);
  }

  private parsePrimitiveValue(): Primitive {
    const ch = this.peek();
    if (!ch) return null;
    if (ch === '"') return this.readQuotedString();
    if (/\d/.test(ch) || ch === '-') return this.readNumber();
    if (ch === '%') return this.readConstant();

    // Metadata only: a bare word, or true / false / null of 0.3
    const raw = this.parseIdent();
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw === 'null') return null;
    return raw;
  }

  private readQuotedString(): string {
    this.expect('"');
    let res = '';

    while (!this.eof()) {
      const ch = this.text[this.i];

      // End of string found
      if (ch === '"') {
        break;
      }

      // Escape sequence start
      if (ch === '\\') {
        this.advance(1); // Skip the backslash

        if (this.eof()) {
          this.addError('Unexpected EOF inside string escape');
          break;
        }

        const esc = this.text[this.i];

        if (esc === 'n') res += '\n';
        else if (esc === 't') res += '\t';
        else if (esc === 'r') res += '\r';
        else if (esc === '"') res += '"';
        else if (esc === '\\') res += '\\';
        else res += esc; // Fallback: append character literally

        this.advance(1); // Move past the escaped char
        continue;
      }

      // Normal character
      res += ch;
      this.advance(1);
    }

    this.expect('"');
    return res;
  }

  private readNumber(): number {
    const start = this.i;
    if (this.peek() === '-') this.advance(1);
    while (/\d/.test(this.peek() || '')) this.advance(1);

    if (this.peek() === '.') {
      this.advance(1);
      while (/\d/.test(this.peek() || '')) this.advance(1);
    }

    if (['e', 'E'].includes(this.peek() || '')) {
      this.advance(1);
      if (['+', '-'].includes(this.peek() || '')) this.advance(1);
      while (/\d/.test(this.peek() || '')) this.advance(1);
    }

    const raw = this.text.substring(start, this.i);
    const num = parseFloat(raw);
    if (Number.isNaN(num)) {
      this.addError(`Invalid number format: ${raw}`);
      return 0;
    }
    return num;
  }

  // =========================================================
  // STACK & STATE HELPERS
  // =========================================================

  private get currentSchema(): Schema | null {
    return this.schemaStack.length > 0 ? this.schemaStack[this.schemaStack.length - 1] : null;
  }

  private createSchema(kind: SchemaKind, typeName: string = ''): Schema {
    const s = new Schema(kind, { typeName });
    this.applyMeta(s);
    this.pushSchema(s);
    return s;
  }

  private pushSchema(s: Schema): void {
    this.schemaStack.push(s);
    if (this.debug) this._dbg(`PUSH SCHEMA ${s.toString().substring(0, 30)}...`);
  }

  private popSchema(): Schema | null {
    const s = this.schemaStack.pop() || null;
    if (s?.isList && s.element) {
      s.applyMeta(s.element);
      s.element.clearMeta();
    }
    if (this.debug) this._dbg(`POP SCHEMA ${s ? s.toString().substring(0, 30) : 'null'}...`);

    return s;
  }

  private get currentNode(): Node | null {
    return this.nodeStack.length > 0 ? this.nodeStack[this.nodeStack.length - 1] : null;
  }

  private pushNode(n: Node): void {
    this.nodeStack.push(n);
    if (this.debug) this._dbg(`PUSH NODE ${n.toString().substring(0, 30)}...`);
  }

  private popNode(): Node | null {
    const n = this.nodeStack.pop() || null;
    if (this.debug) this._dbg(`POP NODE ${n ? n.toString().substring(0, 30) : 'null'}...`);
    return n;
  }

  private createNode(value: Primitive = null): Node {
    let currentS = this.currentSchema;
    if (!currentS) {
      currentS = new Schema(SchemaKind.ANY);
      this.pushSchema(currentS);
    }

    let finalS = currentS;

    if (value !== null) {
      let inferred: Schema | null = null;
      if (typeof value === 'boolean')
        inferred = new Schema(SchemaKind.PRIMITIVE, { typeName: 'bool' });
      else if (typeof value === 'number')
        inferred = new Schema(SchemaKind.PRIMITIVE, { typeName: 'number' });
      else if (typeof value === 'string')
        inferred = new Schema(SchemaKind.PRIMITIVE, { typeName: 'string' });

      if (inferred) {
        let compatible = false;
        if (currentS.kind === SchemaKind.ANY) {
          compatible = true;
          finalS = inferred;
        } else if (currentS.typeName === inferred.typeName) {
          compatible = true;
        } else if (
          currentS.typeName === 'number' &&
          (inferred.typeName === 'int' || inferred.typeName === 'float')
        ) {
          compatible = true;
        }

        if (!compatible) {
          finalS = inferred;
        }
      }
    } else {
      if (currentS.isRecord || currentS.isList) {
        finalS = currentS;
      } else {
        finalS = new Schema(SchemaKind.PRIMITIVE, { typeName: 'null' });
      }
    }

    const node = new Node(finalS, { value });
    this.applyMeta(node);
    this.pushNode(node);
    return node;
  }

  private applyMeta(obj: Node | Schema): void {
    obj.applyMeta(this.pendingMeta);
    this.pendingMeta = new MetaInfo();
  }

  private advance(n: number = 1): string {
    let lastChar = '';
    for (let k = 0; k < n; k++) {
      if (this.i >= this.text.length) break;
      const c = this.text[this.i];
      lastChar = c;
      if (c === '\n') {
        this.line++;
        this.col = 1;
      } else {
        this.col++;
      }
      this.i++;
    }
    return lastChar;
  }

  private skipWhitespace(): void {
    while (!this.eof()) {
      const ch = this.peek();
      if (ch && /\s/.test(ch)) {
        this.advance(1);
      } else {
        break;
      }
    }
  }

  private eof(): boolean {
    return this.i >= this.text.length;
  }
  private peek(): string | null {
    return this.eof() ? null : this.text[this.i];
  }
  private peekNext(): string | null {
    return this.i + 1 < this.text.length ? this.text[this.i + 1] : null;
  }

  private expect(ch: string): boolean {
    if (this.peek() !== ch) {
      this.addError(`Expected '${ch}', got '${this.peek()}'`);
      return false;
    }
    this.advance(1);
    return true;
  }

  private addError(msg: string, pos?: number): void {
    if (this.errors.length >= Decoder.MAX_ERRORS) return;
    if (this.debug) this._dbg(`ERROR: ${msg}`);
    const position = pos === undefined ? this.i : pos;
    this.errors.push(new DecodeError(msg, position, this.currentSchema, this.currentNode));
  }

  private addWarning(msg: string): void {
    if (this.debug) this._dbg(`WARNING: ${msg}`);
    this.warnings.push(new DecodeWarning(msg, this.i, this.currentSchema, this.currentNode));
  }

  private _dbg(msg: string): void {
    if (!this.debug) return;

    const locStr = `${this.line + 1}:${this.col + 1}`;

    const depth = this.nodeStack.length;
    let treePrefix = '';
    if (depth > 0) {
      // Python: "│ " * (depth - 1)
      treePrefix = `${Ansi.DIM + '│ '.repeat(depth - 1)}├─ ${Ansi.RESET}`;
    }

    const start = Math.max(0, this.i - 10);
    const end = Math.min(this.text.length, this.i + 11);

    // Raw Before: replace newlines, pad start
    const rawBefore = this.text.substring(start, this.i).padStart(10).replace(/\n/g, '↩︎');

    // Raw Current: handle EOF, replace whitespace
    // Note: undefined check needed if i is out of bounds (EOF)
    const charAtI = this.text[this.i] || ' ';
    const rawCurrent = charAtI.replace(/\n/g, '↩︎').replace(/ /g, '·').replace(/\t/g, '→');

    // Raw After: replace newlines, pad end
    const rawAfter = this.text
      .substring(this.i + 1, end)
      .padEnd(10)
      .replace(/\n/g, '↩︎');

    const context = `${Ansi.DIM}${rawBefore}${Ansi.RESET}${Ansi.YELLOW}${rawCurrent}${Ansi.RESET}${Ansi.DIM}${rawAfter}${Ansi.RESET}`;

    let msgColor = Ansi.RESET;
    if (msg.includes('ERROR')) {
      msgColor = Ansi.RED;
    } else if (msg.includes('WARNING')) {
      msgColor = Ansi.YELLOW;
    } else if (msg.includes('→')) {
      msgColor = Ansi.GREEN;
    } else if (msg.includes('PUSH') || msg.includes('POP')) {
      msgColor = Ansi.MAGENTA;
    } else if (msg.includes('START') || msg.includes('END')) {
      msgColor = Ansi.DIM;
    }

    console.log(
      `${Ansi.CYAN}|${locStr.padStart(8)}|${Ansi.RESET}${Ansi.DIM} ${Ansi.RESET}${context}${Ansi.DIM}${Ansi.CYAN}|${Ansi.RESET} ${Ansi.YELLOW}${treePrefix}${Ansi.YELLOW}@${depth}${Ansi.RESET} ${Ansi.DIM}|${Ansi.RESET} ${msgColor}${msg}${Ansi.RESET}`,
    );
  }
}
