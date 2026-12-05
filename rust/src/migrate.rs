//! AK-DATA 0.3 text → AK-DATA 0.4 text (`ak-data migrate`; the same rewrite
//! as Python `arkadia.data.migrate` and npm `migrate`).
//!
//! 0.4 changed three things in the data (headers are unchanged):
//!
//! * `{key: value}` is gone: a record with names is `(key: value)`; a
//!   `"quoted key"` becomes a `` `backtick` `` name;
//! * `true`, `false`, `null` are written `%true`, `%false`, `%null` (a bare
//!   word inside `( )` is now a field name);
//! * a bare word that 0.3 read as a string (`(Ada)`) is quoted: `("Ada")`.
//!
//! Only those tokens are rewritten, so comments, layout and metadata stay as
//! they are; `name:value` in `( )` is already 0.4 and stays. A bare word in
//! `( )` without a colon is read the 0.3 way (a string), so run it on 0.3 text.
//!
//! ```
//! assert_eq!(arkadia_data::migrate("{id:1,ok:true}"), "(id:1,ok:%true)");
//! ```

const CONSTANTS: [&str; 3] = ["true", "false", "null"];

fn is_start(c: char) -> bool {
    c.is_ascii_alphabetic() || c == '_'
}

fn is_part(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

fn backtick(name: &str) -> String {
    let mut chars = name.chars();
    if chars.next().is_some_and(is_start) && chars.all(is_part) {
        return name.to_string();
    }
    format!("`{}`", name.replace('\\', "\\\\").replace('`', "\\`"))
}

fn unquote(raw: &str) -> String {
    let inner: Vec<char> = raw.chars().collect();
    let body = if inner.len() >= 2 {
        &inner[1..inner.len() - 1]
    } else {
        &[][..]
    };
    let mut out = String::new();
    let mut i = 0;
    while i < body.len() {
        if body[i] == '\\' && i + 1 < body.len() {
            out.push(match body[i + 1] {
                'n' => '\n',
                't' => '\t',
                'r' => '\r',
                c => c,
            });
            i += 2;
        } else {
            out.push(body[i]);
            i += 1;
        }
    }
    out
}

/// A bare word that 0.3 read as a string (with `words` off).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BareWord(pub String);

struct Migrator {
    t: Vec<char>,
    i: usize,
    out: String,
    words: bool,
    bare: Option<String>,
}

impl Migrator {
    fn peek(&self, k: usize) -> Option<char> {
        self.t.get(self.i + k).copied()
    }
    fn at(&self, c: char) -> bool {
        self.peek(0) == Some(c)
    }
    fn copy(&mut self, n: usize) {
        let end = (self.i + n).min(self.t.len());
        self.out.extend(&self.t[self.i..end]);
        self.i = end;
    }
    fn read_string(&mut self) -> String {
        let start = self.i;
        self.i += 1;
        while self.i < self.t.len() {
            let c = self.t[self.i];
            if c == '\\' {
                self.i += 2;
                continue;
            }
            self.i += 1;
            if c == '"' {
                break;
            }
        }
        self.i = self.i.min(self.t.len());
        self.t[start..self.i].iter().collect()
    }
    fn copy_backtick(&mut self) {
        self.out.push('`');
        self.i += 1;
        while let Some(c) = self.peek(0) {
            if c == '\\' && matches!(self.peek(1), Some('`' | '\\')) {
                self.copy(2);
                continue;
            }
            if c == '\\' {
                self.out.push_str("\\\\"); // 0.3 had no escapes: keep the backslash
                self.i += 1;
                continue;
            }
            self.copy(1);
            if c == '`' {
                return;
            }
        }
    }
    fn copy_comment(&mut self) {
        let mut depth = 0;
        while self.i < self.t.len() {
            if self.at('/') && self.peek(1) == Some('*') {
                depth += 1;
                self.copy(2);
            } else if self.at('*') && self.peek(1) == Some('/') {
                depth -= 1;
                self.copy(2);
                if depth == 0 {
                    return;
                }
            } else if self.at('\\') {
                self.copy(2);
            } else {
                self.copy(1);
            }
        }
    }
    fn read_word(&mut self) -> String {
        let start = self.i;
        while self.peek(0).is_some_and(is_part) {
            self.i += 1;
        }
        self.t[start..self.i].iter().collect()
    }
    fn name(&mut self) {
        if self.at('`') {
            self.copy_backtick();
        } else {
            let w = self.read_word();
            self.out.push_str(&w);
        }
    }

    fn meta(&mut self) -> bool {
        match (self.peek(0), self.peek(1)) {
            (Some('/'), Some('*')) => {
                self.copy_comment();
                true
            }
            (Some('/'), Some('/')) => {
                self.copy(2);
                while self.i < self.t.len() {
                    match (self.peek(0), self.peek(1)) {
                        (Some('/'), Some('/')) => {
                            self.copy(2);
                            break;
                        }
                        (Some('$'), _) => self.attribute(),
                        (Some('/'), Some('*')) => self.copy_comment(),
                        (Some('"'), _) => {
                            let s = self.read_string();
                            self.out.push_str(&s);
                        }
                        (Some('`'), _) => self.copy_backtick(),
                        (Some('='), _) => {
                            self.copy(1);
                            self.primitive_attr();
                        }
                        _ => self.copy(1),
                    }
                }
                true
            }
            (Some('$'), _) => {
                self.attribute();
                true
            }
            (Some('#'), _) => {
                self.copy(1);
                self.name();
                true
            }
            _ => false,
        }
    }

    fn attribute(&mut self) {
        self.copy(1); // $
        self.name();
        let mut j = self.i;
        while matches!(self.t.get(j), Some(' ' | '\t')) {
            j += 1;
        }
        if self.t.get(j) == Some(&'=') {
            self.copy(j - self.i + 1);
            while matches!(self.peek(0), Some(' ' | '\t')) {
                self.copy(1);
            }
            if matches!(self.peek(0), Some('<' | '[' | '(' | '{' | '@')) {
                self.value(); // structured: data
            } else {
                self.primitive_attr();
            }
        }
    }

    fn primitive_attr(&mut self) {
        while matches!(self.peek(0), Some(' ' | '\t')) {
            self.copy(1);
        }
        match self.peek(0) {
            Some('"') => {
                let s = self.read_string();
                self.out.push_str(&s);
            }
            Some(c) if is_start(c) => {
                let w = self.read_word();
                if CONSTANTS.contains(&w.as_str()) {
                    self.out.push('%');
                }
                self.out.push_str(&w);
            }
            _ => {}
        }
    }

    fn skip_ws_meta(&mut self) {
        while let Some(c) = self.peek(0) {
            if c.is_whitespace() {
                self.copy(1);
            } else if !self.meta() {
                return;
            }
        }
    }

    /// Copies a header `<…>`: types and names, nothing changes inside.
    fn header(&mut self) {
        let mut depth = 0;
        while let Some(c) = self.peek(0) {
            match c {
                '`' => {
                    self.copy_backtick();
                    continue;
                }
                '"' => {
                    let s = self.read_string();
                    self.out.push_str(&s);
                    continue;
                }
                '$' => {
                    self.attribute();
                    continue;
                }
                '/' if matches!(self.peek(1), Some('*' | '/')) => {
                    self.meta();
                    continue;
                }
                '<' => depth += 1,
                '>' => {
                    depth -= 1;
                    if depth == 0 {
                        self.copy(1);
                        return;
                    }
                }
                _ => {}
            }
            self.copy(1);
        }
    }

    /// Rewrites one value (with its header / @Type prefix).
    fn value(&mut self) {
        self.skip_ws_meta();
        match self.peek(0) {
            Some('<') => {
                self.header();
                self.value();
            }
            Some('@') => {
                self.copy(1);
                self.name();
                let mut j = self.i;
                while self.t.get(j).is_some_and(|c| c.is_whitespace()) {
                    j += 1;
                }
                if self.t.get(j) == Some(&'<') {
                    self.copy(j - self.i);
                    self.header();
                }
                self.value();
            }
            Some('(' | '[' | '{') => self.group(),
            Some('"') => {
                let s = self.read_string();
                self.out.push_str(&s);
            }
            Some('%') => {
                self.copy(1);
                let w = self.read_word();
                self.out.push_str(&w);
            }
            Some(c) if is_start(c) => {
                let w = self.read_word();
                if CONSTANTS.contains(&w.as_str()) {
                    self.out.push('%');
                    self.out.push_str(&w);
                } else {
                    if !self.words && self.bare.is_none() {
                        self.bare = Some(w.clone());
                    }
                    self.out.push('"');
                    self.out.push_str(&w);
                    self.out.push('"');
                }
            }
            Some('`') => self.copy_backtick(),
            Some(_) => {
                // a number or anything else: copy up to a delimiter
                while let Some(c) = self.peek(0) {
                    if c.is_whitespace() || ",)]}>".contains(c) {
                        break;
                    }
                    self.copy(1);
                }
            }
            None => {}
        }
    }

    fn group(&mut self) {
        let open = self.peek(0).unwrap_or('(');
        let close = match open {
            '(' => ')',
            '[' => ']',
            _ => '}',
        };
        let named = open == '{';
        self.out.push(if named { '(' } else { open });
        self.i += 1;
        while self.i < self.t.len() {
            self.skip_ws_meta();
            let c = match self.peek(0) {
                Some(c) => c,
                None => return,
            };
            if c == close {
                self.out.push(if named { ')' } else { close });
                self.i += 1;
                return;
            }
            if c == ',' {
                self.copy(1);
                continue;
            }
            if !named && open == '(' && self.name_colon() {
                // 0.4 name:value: already new
            } else if named {
                // a key: name, `name` or "string", then :
                if c == '"' {
                    let key = unquote(&self.read_string());
                    self.out.push_str(&if key.is_empty() {
                        "``".to_string()
                    } else {
                        backtick(&key)
                    });
                } else if c == '`' {
                    self.copy_backtick();
                } else if is_start(c) {
                    let w = self.read_word();
                    self.out.push_str(&w);
                }
                while self.peek(0).is_some_and(char::is_whitespace) {
                    self.copy(1);
                }
                if self.at(':') {
                    self.copy(1);
                }
            }
            let start = self.i;
            self.value();
            if self.i == start {
                self.copy(1); // stray character: copy it, keep going
            }
        }
    }

    /// At `name:` (0.4) inside ( ): copies the name and the colon.
    fn name_colon(&mut self) -> bool {
        let mut j = self.i;
        match self.t.get(j) {
            Some('`') => {
                j += 1;
                while j < self.t.len() && self.t[j] != '`' {
                    j += if self.t[j] == '\\' { 2 } else { 1 };
                }
                j += 1;
            }
            Some(&c) if is_start(c) => {
                while self.t.get(j).is_some_and(|c| is_part(*c)) {
                    j += 1;
                }
            }
            _ => return false,
        }
        let mut k = j;
        while self.t.get(k).is_some_and(|c| c.is_whitespace()) {
            k += 1;
        }
        if self.t.get(k) != Some(&':') {
            return false;
        }
        self.copy(k + 1 - self.i);
        true
    }

    fn run(mut self) -> (String, Option<String>) {
        while self.i < self.t.len() {
            self.skip_ws_meta();
            if self.i >= self.t.len() {
                break;
            }
            match self.peek(0) {
                Some('@') => {
                    // @Name<…> declaration or the root value of a named type
                    self.copy(1);
                    self.name();
                    while self.peek(0).is_some_and(char::is_whitespace) {
                        self.copy(1);
                    }
                    if self.at('<') {
                        self.header();
                    }
                }
                Some('<') => self.header(),
                _ => {
                    let start = self.i;
                    self.value();
                    if self.i == start {
                        self.copy(1);
                    }
                }
            }
        }
        (self.out, self.bare)
    }
}

fn run(text: &str, words: bool) -> (String, Option<String>) {
    Migrator {
        t: text.chars().collect(),
        i: 0,
        out: String::with_capacity(text.len() + 16),
        words,
        bare: None,
    }
    .run()
}

/// Rewrites AK-DATA 0.3 text as 0.4 (see the module documentation). Bare
/// words (0.3 strings without quotes) are quoted.
pub fn migrate(text: &str) -> String {
    run(text, true).0
}

/// Like [`migrate`], but a bare word is an error: the rewrite is only
/// mechanical when the 0.3 text quoted its strings.
pub fn migrate_strict(text: &str) -> Result<String, BareWord> {
    match run(text, false) {
        (_, Some(word)) => Err(BareWord(word)),
        (out, None) => Ok(out),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_the_0_3_forms() {
        assert_eq!(
            migrate(r#"{id:1,ok:true,"x y":null,"":0}"#),
            "(id:1,ok:%true,`x y`:%null,``:0)"
        );
        assert_eq!(
            migrate("<a:number>(Ada, null) /* c {x} */ $v=true"),
            "<a:number>(\"Ada\", %null) /* c {x} */ $v=%true"
        );
        assert_eq!(
            migrate("<[x]>[<any> {a:[true,{b:false}]}]"),
            "<[x]>[<any> (a:[%true,(b:%false)])]"
        );
        assert_eq!(migrate("@P<x:number>\n@P(1)"), "@P<x:number>\n@P(1)");
        let history = "<n:number>(3)\n// $changes=<[id:string,changes:<[op:string,old:number]>]>[(\"9f\",[(\"change\",null)])] //";
        assert!(migrate(history).contains("(\"change\",%null)"));
        assert_eq!(migrate_strict("(Ada)"), Err(BareWord("Ada".to_string())));
    }

    #[test]
    fn leaves_0_4_text_unchanged() {
        for t in [
            "<a:number,b:number>(b:3)",
            "(``:1,`x y`:2,`a\\`b`:3)",
            "<[a:number,b:number]>[(1,2),(,3)]",
            "[%true,%false,%null]",
        ] {
            assert_eq!(migrate(t), t);
        }
    }
}
