"""
AK-DATA 0.3 text → AK-DATA 0.4 text.

0.4 changed three things in the data (headers are unchanged):

* ``{key: value}`` is gone: a record with names is ``(key: value)``;
  a ``"quoted key"`` becomes a ```backtick``` name.
* ``true``, ``false``, ``null`` are written ``%true``, ``%false``, ``%null``
  (a bare word inside ``( )`` is now a field name).
* a bare word that 0.3 read as a string (``(Ada)``) is quoted: ``("Ada")``.

``migrate`` rewrites only those tokens, so comments, layout and metadata stay as
they are; ``name:value`` inside ``( )`` is already 0.4 and stays. A bare word
in ``( )`` without a colon is read the 0.3 way (a string): run it on 0.3 text.

    from arkadia.data import migrate
    migrate('{id:1,ok:true}')    # '(id:1,ok:%true)'
"""

from __future__ import annotations

CONSTANTS = ("true", "false", "null")


def _is_start(ch: str) -> bool:
    return ch.isalpha() or ch == "_"


def _is_part(ch: str) -> bool:
    return ch.isalnum() or ch == "_"


def _backtick(name: str) -> str:
    if name and _is_start(name[0]) and all(_is_part(c) for c in name):
        return name
    return "`" + name.replace("\\", "\\\\").replace("`", "\\`") + "`"


class _Migrator:
    def __init__(self, text: str, words: bool = True):
        self.words = words  # False: a bare word (0.3 string) is an error
        self.t = text
        self.i = 0
        self.out: list[str] = []

    # -- low level ---------------------------------------------------------

    def peek(self, k: int = 0) -> str:
        j = self.i + k
        return self.t[j] if j < len(self.t) else ""

    def copy(self, n: int = 1) -> None:
        self.out.append(self.t[self.i : self.i + n])
        self.i += n

    def next_non_ws(self) -> str:
        j = self.i
        while j < len(self.t) and self.t[j].isspace():
            j += 1
        return self.t[j] if j < len(self.t) else ""

    def read_string(self) -> str:
        """Copies nothing; returns the raw "…" text (with quotes)."""
        start = self.i
        self.i += 1
        while self.i < len(self.t):
            ch = self.t[self.i]
            if ch == "\\":
                self.i += 2
                continue
            self.i += 1
            if ch == '"':
                break
        return self.t[start : self.i]

    def copy_backtick(self) -> None:
        self.out.append("`")
        self.i += 1
        while self.i < len(self.t):
            ch = self.t[self.i]
            if ch == "\\" and self.peek(1) in ("`", "\\"):
                self.copy(2)
                continue
            if ch == "\\":
                self.out.append("\\\\")  # 0.3 had no escapes: keep the backslash
                self.i += 1
                continue
            self.copy()
            if ch == "`":
                return

    def copy_comment(self) -> None:
        depth = 0
        while self.i < len(self.t):
            if self.peek() == "/" and self.peek(1) == "*":
                depth += 1
                self.copy(2)
            elif self.peek() == "*" and self.peek(1) == "/":
                depth -= 1
                self.copy(2)
                if depth == 0:
                    return
            elif self.peek() == "\\":
                self.copy(2)
            else:
                self.copy()

    def read_word(self) -> str:
        start = self.i
        while self.i < len(self.t) and _is_part(self.t[self.i]):
            self.i += 1
        return self.t[start : self.i]

    # -- metadata ----------------------------------------------------------

    def meta(self) -> bool:
        """Copies one comment / attribute / tag / meta block; False if none."""
        ch, nx = self.peek(), self.peek(1)
        if ch == "/" and nx == "*":
            self.copy_comment()
            return True
        if ch == "/" and nx == "/":
            self.copy(2)
            while self.i < len(self.t):
                if self.peek() == "/" and self.peek(1) == "/":
                    self.copy(2)
                    break
                if self.peek() == "$":
                    self.attribute()
                elif self.peek() == "/" and self.peek(1) == "*":
                    self.copy_comment()
                elif self.peek() == '"':
                    self.out.append(self.read_string())
                elif self.peek() == "`":
                    self.copy_backtick()
                elif self.peek() == "=":
                    self.copy()
                    self.primitive_attr()
                else:
                    self.copy()
            return True
        if ch == "$":
            self.attribute()
            return True
        if ch == "#":
            self.copy()
            if self.peek() == "`":
                self.copy_backtick()
            else:
                self.out.append(self.read_word())
            return True
        return False

    def attribute(self) -> None:
        self.copy()  # $
        if self.peek() == "`":
            self.copy_backtick()
        else:
            self.out.append(self.read_word())
        j = self.i
        while j < len(self.t) and self.t[j] in " \t":
            j += 1
        if j < len(self.t) and self.t[j] == "=":
            self.copy(j - self.i + 1)
            while self.peek() in (" ", "\t"):
                self.copy()
            if self.peek() in ("<", "[", "(", "{", "@"):
                self.value()  # structured: data
            else:
                self.primitive_attr()

    def primitive_attr(self) -> None:
        while self.peek() in (" ", "\t"):
            self.copy()
        ch = self.peek()
        if ch == '"':
            self.out.append(self.read_string())
        elif ch and _is_start(ch):
            word = self.read_word()
            self.out.append("%" + word if word in CONSTANTS else word)

    # -- structure -----------------------------------------------------------

    def skip_ws_meta(self) -> None:
        while self.i < len(self.t):
            if self.peek().isspace():
                self.copy()
            elif not self.meta():
                return

    def header(self) -> None:
        """Copies a header <…> (types and names; nothing changes inside)."""
        depth = 0
        while self.i < len(self.t):
            ch = self.peek()
            if ch == "`":
                self.copy_backtick()
                continue
            if ch == '"':
                self.out.append(self.read_string())
                continue
            if ch == "$":
                self.attribute()
                continue
            if ch == "/" and self.peek(1) in ("*", "/"):
                self.meta()
                continue
            if ch == "<":
                depth += 1
            elif ch == ">":
                depth -= 1
                if depth == 0:
                    self.copy()
                    return
            self.copy()

    def value(self) -> None:
        """Rewrites one value (with its header / @Type prefix)."""
        self.skip_ws_meta()
        ch = self.peek()
        if ch == "<":
            self.header()
            self.value()
        elif ch == "@":
            self.copy()
            if self.peek() == "`":
                self.copy_backtick()
            else:
                self.out.append(self.read_word())
            j = self.i
            while j < len(self.t) and self.t[j].isspace():
                j += 1
            if j < len(self.t) and self.t[j] == "<":
                self.copy(j - self.i)
                self.header()
            self.value()
        elif ch in ("(", "[", "{"):
            self.group()
        elif ch == '"':
            self.out.append(self.read_string())
        elif ch == "%":
            self.copy()
            self.out.append(self.read_word())
        elif ch and _is_start(ch):
            word = self.read_word()
            if word in CONSTANTS:
                self.out.append("%" + word)
            elif not self.words:
                raise ValueError(f"bare word {word!r}")
            else:
                self.out.append('"' + word + '"')
        elif ch == "`":
            self.copy_backtick()
        elif ch:
            # number or anything else: copy up to a delimiter
            while self.i < len(self.t) and not (
                self.peek().isspace() or self.peek() in ",)]}>"
            ):
                self.copy()

    def name_colon(self) -> bool:
        """At ``name:`` (0.4) inside ( ): copies the name and the colon."""
        j = self.i
        t = self.t
        if j < len(t) and t[j] == "`":
            j += 1
            while j < len(t) and t[j] != "`":
                j += 2 if t[j] == "\\" else 1
            j += 1
        elif j < len(t) and _is_start(t[j]):
            while j < len(t) and _is_part(t[j]):
                j += 1
        else:
            return False
        k = j
        while k < len(t) and t[k].isspace():
            k += 1
        if k >= len(t) or t[k] != ":":
            return False
        self.copy(k + 1 - self.i)
        return True

    def group(self) -> None:
        open_ch = self.peek()
        close = {"(": ")", "[": "]", "{": "}"}[open_ch]
        named = open_ch == "{"
        self.out.append("(" if named else open_ch)
        self.i += 1
        while self.i < len(self.t):
            self.skip_ws_meta()
            ch = self.peek()
            if not ch:
                return
            if ch == close:
                self.out.append(")" if named else close)
                self.i += 1
                return
            if ch == ",":
                self.copy()
                continue
            if not named and open_ch == "(" and self.name_colon():
                pass  # 0.4 name:value: already new
            elif named:
                # a key: name, `name` or "string", then :
                if ch == '"':
                    raw = self.read_string()
                    key = _unquote(raw)
                    self.out.append(_backtick(key) if key else "``")
                elif ch == "`":
                    self.copy_backtick()
                elif _is_start(ch):
                    self.out.append(self.read_word())
                while self.peek().isspace():
                    self.copy()
                if self.peek() == ":":
                    self.copy()
            start = self.i
            self.value()
            if self.i == start:  # stray character: copy it, keep going
                self.copy()


def _unquote(raw: str) -> str:
    body = raw[1:-1] if len(raw) >= 2 else ""
    out = []
    i = 0
    escapes = {"n": "\n", "t": "\t", "r": "\r"}
    while i < len(body):
        ch = body[i]
        if ch == "\\" and i + 1 < len(body):
            out.append(escapes.get(body[i + 1], body[i + 1]))
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def migrate(text: str, *, words: bool = True) -> str:
    """Rewrites AK-DATA 0.3 text as 0.4 (see the module doc). words=False
    raises ValueError on a bare word instead of quoting it."""
    m = _Migrator(text, words)
    while m.i < len(m.t):
        m.skip_ws_meta()
        if m.i >= len(m.t):
            break
        ch = m.peek()
        if ch == "@":
            # @Name<…> declaration or the root value of a named type
            m.copy()
            if m.peek() == "`":
                m.copy_backtick()
            else:
                m.out.append(m.read_word())
            while m.peek().isspace():
                m.copy()
            if m.peek() == "<":
                m.header()
            continue
        if ch == "<":
            m.header()
            continue
        start = m.i
        m.value()
        if m.i == start:
            m.copy()
    return "".join(m.out)
