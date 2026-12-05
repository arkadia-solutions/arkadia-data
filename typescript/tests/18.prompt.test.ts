import { describe, expect, it } from 'vitest';
import { buildPrompt } from '../src/index';

describe('buildPrompt', () => {
  it('trims the line breaks after the data, in linear time', () => {
    // Many line breaks inside the payload (pretty JSON): the old
    // /\n+$/ was quadratic on such text (CodeQL js/polynomial-redos).
    const rows = Array.from({ length: 20000 }, (_, i) => ({ id: i }));
    const started = Date.now();
    const text = buildPrompt({ rows }, 'How many?', 'json');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(text).toContain('\n</data>');
    expect(text).not.toMatch(/\n\n<\/data>/);
  });
});
