import { describe, expect, it } from 'vitest';
import { answerPrompt, decode, encode, migrate } from '../src/index';
import corpus from './fixtures/conformance.json';

// Shared vectors (tests/fixtures/conformance.json, the same in Rust and Python).
// JSON.stringify compares key order too.
describe('shared semantic corpus', () => {
  for (const [i, data] of corpus.cases.entries()) {
    it(`case ${i}`, () => {
      for (const compact of [true, false]) {
        const out = decode(encode(data, { compact }));
        expect(out.errors).toEqual([]);
        expect(out.node.dict()).toEqual(data);
        // Integer-like keys ("0") are ordered first by JavaScript itself.
        if (!JSON.stringify(data).match(/"\d+":/)) {
          expect(JSON.stringify(out.node.dict())).toBe(JSON.stringify(data));
        }
      }
    });
  }
});

describe('decode vectors', () => {
  for (const c of corpus.decode) {
    it(c.akd, () => {
      const out = decode(c.akd);
      expect(out.errors).toEqual([]);
      expect(JSON.stringify(out.node.dict())).toBe(JSON.stringify(c.json));
    });
  }
});

describe('error vectors', () => {
  for (const c of corpus.errors) {
    it(c.akd, () => {
      const first = decode(c.akd).errors[0];
      expect([first.message, first.position]).toEqual([c.error, c.position]);
    });
  }
});

describe('migrate vectors', () => {
  for (const c of corpus.migrate) {
    it(c.from, () => {
      expect(migrate(c.from)).toBe(c.to);
      expect(migrate(c.to)).toBe(c.to);
    });
  }
});

describe('answer prompt vectors', () => {
  for (const [i, c] of corpus.answer_prompt.entries()) {
    it(`prompt ${i}`, () => {
      expect(answerPrompt(c.example, { definition: c.definition, width: c.width })).toBe(c.text);
    });
  }
});
