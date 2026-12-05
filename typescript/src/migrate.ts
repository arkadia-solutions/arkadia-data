/**
 * AK-DATA 0.3 text → AK-DATA 0.4 text (the same rewrite as Python
 * `arkadia.data.migrate` and `ak-data migrate`).
 *
 * 0.4 changed three things in the data (headers are unchanged):
 * - `{key: value}` is gone: a record with names is `(key: value)`; a
 *   `"quoted key"` becomes a `` `backtick` `` name;
 * - `true`, `false`, `null` are written `%true`, `%false`, `%null` (a bare
 *   word inside `( )` is now a field name);
 * - a bare word that 0.3 read as a string (`(Ada)`) is quoted: `("Ada")`.
 *
 * Only those tokens are rewritten: comments, layout and metadata stay;
 * `name:value` in `( )` is already 0.4 and stays. A bare word in `( )` without
 * a colon is read the 0.3 way (a string), so run it on 0.3 text.
 *
 *     migrate('{id:1,ok:true}')   // '(id:1,ok:%true)'
 */

const CONSTANTS = new Set(['true', 'false', 'null']);
const isStart = (ch: string): boolean => /^[a-zA-Z_]$/.test(ch);
const isPart = (ch: string): boolean => /^[a-zA-Z0-9_]$/.test(ch);
const isSpace = (ch: string): boolean => ch !== '' && /\s/.test(ch);

function backtick(name: string): string {
  if (name && isStart(name[0]) && [...name].every(isPart)) return name;
  return `\`${name.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;
}

function unquote(raw: string): string {
  const body = raw.length >= 2 ? raw.slice(1, -1) : '';
  const esc: Record<string, string> = { n: '\n', t: '\t', r: '\r' };
  let out = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\' && i + 1 < body.length) {
      out += esc[body[i + 1]] ?? body[i + 1];
      i++;
    } else out += body[i];
  }
  return out;
}

class Migrator {
  private i = 0;
  private out: string[] = [];

  constructor(
    private t: string,
    private words: boolean,
  ) {}

  result(): string {
    while (this.i < this.t.length) {
      this.skipWsMeta();
      if (this.i >= this.t.length) break;
      const ch = this.peek();
      if (ch === '@') {
        // @Name<…> declaration or the root value of a named type
        this.copy();
        if (this.peek() === '`') this.copyBacktick();
        else this.out.push(this.readWord());
        while (isSpace(this.peek())) this.copy();
        if (this.peek() === '<') this.header();
        continue;
      }
      if (ch === '<') {
        this.header();
        continue;
      }
      const start = this.i;
      this.value();
      if (this.i === start) this.copy();
    }
    return this.out.join('');
  }

  private peek(k = 0): string {
    return this.t[this.i + k] ?? '';
  }

  private copy(n = 1): void {
    this.out.push(this.t.slice(this.i, this.i + n));
    this.i += n;
  }

  private readString(): string {
    const start = this.i;
    this.i++;
    while (this.i < this.t.length) {
      const ch = this.t[this.i];
      if (ch === '\\') {
        this.i += 2;
        continue;
      }
      this.i++;
      if (ch === '"') break;
    }
    return this.t.slice(start, this.i);
  }

  private copyBacktick(): void {
    this.out.push('`');
    this.i++;
    while (this.i < this.t.length) {
      const ch = this.t[this.i];
      if (ch === '\\' && (this.peek(1) === '`' || this.peek(1) === '\\')) {
        this.copy(2);
        continue;
      }
      if (ch === '\\') {
        this.out.push('\\\\'); // 0.3 had no escapes: keep the backslash
        this.i++;
        continue;
      }
      this.copy();
      if (ch === '`') return;
    }
  }

  private copyComment(): void {
    let depth = 0;
    while (this.i < this.t.length) {
      if (this.peek() === '/' && this.peek(1) === '*') {
        depth++;
        this.copy(2);
      } else if (this.peek() === '*' && this.peek(1) === '/') {
        depth--;
        this.copy(2);
        if (depth === 0) return;
      } else if (this.peek() === '\\') this.copy(2);
      else this.copy();
    }
  }

  private readWord(): string {
    const start = this.i;
    while (this.i < this.t.length && isPart(this.t[this.i])) this.i++;
    return this.t.slice(start, this.i);
  }

  private meta(): boolean {
    const ch = this.peek();
    const nx = this.peek(1);
    if (ch === '/' && nx === '*') {
      this.copyComment();
      return true;
    }
    if (ch === '/' && nx === '/') {
      this.copy(2);
      while (this.i < this.t.length) {
        if (this.peek() === '/' && this.peek(1) === '/') {
          this.copy(2);
          break;
        }
        if (this.peek() === '$') this.attribute();
        else if (this.peek() === '/' && this.peek(1) === '*') this.copyComment();
        else if (this.peek() === '"') this.out.push(this.readString());
        else if (this.peek() === '`') this.copyBacktick();
        else if (this.peek() === '=') {
          this.copy();
          this.primitiveAttr();
        } else this.copy();
      }
      return true;
    }
    if (ch === '$') {
      this.attribute();
      return true;
    }
    if (ch === '#') {
      this.copy();
      if (this.peek() === '`') this.copyBacktick();
      else this.out.push(this.readWord());
      return true;
    }
    return false;
  }

  private attribute(): void {
    this.copy(); // $
    if (this.peek() === '`') this.copyBacktick();
    else this.out.push(this.readWord());
    let j = this.i;
    while (j < this.t.length && (this.t[j] === ' ' || this.t[j] === '\t')) j++;
    if (this.t[j] === '=') {
      this.copy(j - this.i + 1);
      while (this.peek() === ' ' || this.peek() === '\t') this.copy();
      if ('<[({@'.includes(this.peek()) && this.peek() !== '') this.value();
      else this.primitiveAttr();
    }
  }

  private primitiveAttr(): void {
    while (this.peek() === ' ' || this.peek() === '\t') this.copy();
    const ch = this.peek();
    if (ch === '"') this.out.push(this.readString());
    else if (ch && isStart(ch)) {
      const word = this.readWord();
      this.out.push(CONSTANTS.has(word) ? `%${word}` : word);
    }
  }

  private skipWsMeta(): void {
    while (this.i < this.t.length) {
      if (isSpace(this.peek())) this.copy();
      else if (!this.meta()) return;
    }
  }

  private header(): void {
    let depth = 0;
    while (this.i < this.t.length) {
      const ch = this.peek();
      if (ch === '`') {
        this.copyBacktick();
        continue;
      }
      if (ch === '"') {
        this.out.push(this.readString());
        continue;
      }
      if (ch === '$') {
        this.attribute();
        continue;
      }
      if (ch === '/' && (this.peek(1) === '*' || this.peek(1) === '/')) {
        this.meta();
        continue;
      }
      if (ch === '<') depth++;
      else if (ch === '>') {
        depth--;
        if (depth === 0) {
          this.copy();
          return;
        }
      }
      this.copy();
    }
  }

  private value(): void {
    this.skipWsMeta();
    const ch = this.peek();
    if (ch === '<') {
      this.header();
      this.value();
    } else if (ch === '@') {
      this.copy();
      if (this.peek() === '`') this.copyBacktick();
      else this.out.push(this.readWord());
      let j = this.i;
      while (j < this.t.length && isSpace(this.t[j])) j++;
      if (this.t[j] === '<') {
        this.copy(j - this.i);
        this.header();
      }
      this.value();
    } else if (ch === '(' || ch === '[' || ch === '{') {
      this.group();
    } else if (ch === '"') {
      this.out.push(this.readString());
    } else if (ch === '%') {
      this.copy();
      this.out.push(this.readWord());
    } else if (ch && isStart(ch)) {
      const word = this.readWord();
      if (CONSTANTS.has(word)) this.out.push(`%${word}`);
      else if (!this.words) throw new Error(`bare word '${word}'`);
      else this.out.push(`"${word}"`);
    } else if (ch === '`') {
      this.copyBacktick();
    } else if (ch) {
      // a number or anything else: copy up to a delimiter
      while (this.i < this.t.length && !isSpace(this.peek()) && !',)]}>'.includes(this.peek())) {
        this.copy();
      }
    }
  }

  /** At `name:` (0.4) inside ( ): copies the name and the colon. */
  private nameColon(): boolean {
    const t = this.t;
    let j = this.i;
    if (t[j] === '`') {
      j++;
      while (j < t.length && t[j] !== '`') j += t[j] === '\\' ? 2 : 1;
      j++;
    } else if (j < t.length && isStart(t[j])) {
      while (j < t.length && isPart(t[j])) j++;
    } else return false;
    let k = j;
    while (k < t.length && isSpace(t[k])) k++;
    if (t[k] !== ':') return false;
    this.copy(k + 1 - this.i);
    return true;
  }

  private group(): void {
    const open = this.peek();
    const close = open === '(' ? ')' : open === '[' ? ']' : '}';
    const named = open === '{';
    this.out.push(named ? '(' : open);
    this.i++;
    while (this.i < this.t.length) {
      this.skipWsMeta();
      const ch = this.peek();
      if (!ch) return;
      if (ch === close) {
        this.out.push(named ? ')' : close);
        this.i++;
        return;
      }
      if (ch === ',') {
        this.copy();
        continue;
      }
      if (!named && open === '(' && this.nameColon()) {
        // 0.4 name:value: already new
      } else if (named) {
        // a key: name, `name` or "string", then :
        if (ch === '"') {
          const key = unquote(this.readString());
          this.out.push(key ? backtick(key) : '``');
        } else if (ch === '`') this.copyBacktick();
        else if (isStart(ch)) this.out.push(this.readWord());
        while (isSpace(this.peek())) this.copy();
        if (this.peek() === ':') this.copy();
      }
      const start = this.i;
      this.value();
      if (this.i === start) this.copy(); // stray character: copy it, keep going
    }
  }
}

/**
 * Rewrites AK-DATA 0.3 text as 0.4. `words: false` throws on a bare word
 * (a 0.3 unquoted string) instead of quoting it.
 */
export function migrate(text: string, options: { words?: boolean } = {}): string {
  return new Migrator(text, options.words ?? true).result();
}
