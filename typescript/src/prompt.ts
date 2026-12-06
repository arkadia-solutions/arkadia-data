/**
 * Copy-paste prompts: data + format definition + question + answer format,
 * for ChatGPT, Gemini, Claude or any chat model. Same text as the Python
 * package (arkadia.bench.prompts), so prompts are identical across languages.
 */
import { DEFAULT_CONFIG, type EncoderConfig } from './config';
import { Encoder } from './core/Encoder';
import { parseDataToNode } from './core/Parser';
import { pretty } from './layout';

function encode(data: unknown, config: Partial<EncoderConfig>): string {
  return new Encoder({ ...DEFAULT_CONFIG, ...config }).encode(parseDataToNode(data));
}

export const FORMAT_DEFINITION =
  'AK-DATA (Arkadia Data Format): <a:type,b:type> is a header; (v1,v2) is a record whose values follow the header order.\n' +
  '<[a:type,...]>[(...),(...)] is a list of records sharing that header; headers nest, e.g. items:<[sku:string,qty:number]>.\n' +
  'In ( ), name:value gives a field by name and the next values follow it; (,v) skips a field; <type> before a value overrides its type.\n' +
  'Strings are quoted; numbers as in JSON; constants are %true, %false, %null; /*...*/, $attr, #tag are metadata, not data.\n' +
  'A record with fewer values than its header has only the first fields; //$size=N// before list items is their count.';

export const TOON_DEFINITION =
  'TOON (Token-Oriented Object Notation) — how to read it:\n' +
  '- Indentation shows nesting; "key: value" is a field.\n' +
  '- key[N]{f1,f2,...}: is followed by N rows of comma-separated values in field order.\n' +
  '- key[N]: a,b,c is a list of N values; "- " starts an item of a list of objects.';

export type PromptFormat = 'json' | 'json-min' | 'toon' | 'akd' | 'akcd';

export const FORMAT_NAMES: Record<PromptFormat, string> = {
  json: 'JSON',
  'json-min': 'JSON (minified)',
  toon: 'TOON',
  akd: 'AK-DATA',
  akcd: 'AK-DATA COMPACT',
};

const ALIASES: Record<string, PromptFormat> = {
  json: 'json',
  'json-min': 'json-min',
  toon: 'toon',
  akd: 'akd',
  'ak-data': 'akd',
  akdata: 'akd',
  akcd: 'akcd',
  'ak-data-compact': 'akcd',
  compact: 'akcd',
};

/** Accepts json, toon, ak-data, ak-data-compact (any case, spaces or underscores). */
export function normalizeFormat(name: string): PromptFormat {
  const key =
    ALIASES[
      name
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, '-')
    ];
  if (!key)
    throw new Error(`Unknown format '${name}'. Use one of: json, toon, ak-data, ak-data-compact`);
  return key;
}

/** Answer shape: list name and [field, type] pairs. */
export interface AnswerShape {
  name: string;
  fields: [string, string][];
}

export interface PromptOptions {
  answer?: AnswerShape;
  definition?: boolean;
  /** TOON encoder (e.g. `encode` from @toon-format/toon); required for format 'toon'. */
  toonEncode?: (data: unknown) => string;
}

export function encodeAs(
  data: unknown,
  format: PromptFormat,
  toonEncode?: (d: unknown) => string,
): string {
  switch (format) {
    case 'json':
      return JSON.stringify(data, null, 2);
    case 'json-min':
      return JSON.stringify(data);
    case 'akd':
      return encode(data, { compact: false });
    case 'akcd':
      return encode(data, { compact: true, escapeNewLines: true });
    case 'toon':
      if (!toonEncode)
        throw new Error(
          "TOON needs the optional package '@toon-format/toon' (npm i @toon-format/toon)",
        );
      return toonEncode(data);
  }
}

function answerInstruction(format: PromptFormat, answer: AnswerShape): string {
  const { name, fields } = answer;
  if (format === 'akd' || format === 'akcd') {
    const header = `<${name}:<[${fields.map(([f, t]) => `${f}:${t}`).join(',')}]>>`;
    return (
      'Answer in AK-DATA only (no prose, no code fences), with exactly this ' +
      `header and one record per item:\n${header}`
    );
  }
  if (format === 'toon') {
    const cols = fields.map(([f]) => f).join(',');
    return `Answer in TOON only (no prose, no code fences): ${name}[N]{${cols}}: followed by one row per item.`;
  }
  const shape = fields.map(([f, t]) => `"${f}": <${t}>`).join(', ');
  return `Answer with JSON only (no prose): {"${name}": [{${shape}}, ...]}`;
}

/**
 * The text without the line breaks at its end. A loop, not /\n+$/: that
 * regular expression is quadratic on text with many line breaks inside.
 */
function trimNewlines(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 10) end--;
  return text.slice(0, end);
}

/** The full prompt text: intro, format definition, data, question, answer format. */
export function buildPrompt(
  data: unknown,
  question: string,
  format: string = 'akcd',
  options: PromptOptions = {},
): string {
  const fmt = normalizeFormat(format);
  // Readable AK-DATA is laid out to 80 columns (same as Python and Rust).
  const payload =
    fmt === 'akd'
      ? pretty(encodeAs(data, 'akcd'), 80)
      : trimNewlines(encodeAs(data, fmt, options.toonEncode));
  const intro: Partial<Record<PromptFormat, string>> = {
    akd: 'AK-DATA',
    akcd: 'AK-DATA (compact, single-line form)',
  };
  const parts = [`The data below is in ${intro[fmt] ?? FORMAT_NAMES[fmt]}.`];
  const withDefinition = options.definition !== false;
  if (withDefinition && (fmt === 'akd' || fmt === 'akcd')) parts.push(FORMAT_DEFINITION);
  else if (withDefinition && fmt === 'toon') parts.push(TOON_DEFINITION);
  parts.push(`<data>\n${payload}\n</data>`);
  parts.push(`Question: ${question}`);
  if (options.answer) parts.push(answerInstruction(fmt, options.answer));
  return `${parts.join('\n\n')}\n`;
}

/** The example data is shown as a filled answer up to this length (characters). */
const EXAMPLE_LIMIT = 600;

/**
 * Instructions for a model to answer in AK-DATA shaped like `example`, ready to
 * paste after a question (the same text as `ak-data FILE --prompt-output` and
 * Python `answer_prompt`): what to write, the format definition (optional), the
 * header to start with, the shape to fill — types where the values go, one
 * record per item — and, when it is short, the example itself as a filled
 * answer.
 */
export function answerPrompt(
  example: unknown,
  options: { definition?: boolean; width?: number } = {},
): string {
  const template = (includeSchema: boolean) =>
    encode(example, { compact: true, escapeNewLines: true, promptOutput: true, includeSchema });
  const full = template(true);
  const body = template(false);
  const header = (body && full.endsWith(body) ? full.slice(0, -body.length) : full).trim();
  const shape = pretty(body, options.width ?? 80);
  const parts = ['Answer in AK-DATA only: no prose, no code fences.'];
  if (options.definition !== false) parts.push(FORMAT_DEFINITION);
  if (header) parts.push(`Start the answer with exactly this header:\n${header}`);
  parts.push(
    'Then the values, in the order of the header. The shape to fill (a type stands where a ' +
      `value goes; a record followed by "repeat" is written once per item):\n${shape}`,
  );
  const filled = encode(example, { compact: true, escapeNewLines: true });
  if ([...filled].length <= EXAMPLE_LIMIT) {
    parts.push(`A filled answer looks like this (values by position, no names):\n${filled}`);
  }
  parts.push(
    'Rules: strings in double quotes; numbers without units or thousands separators; ' +
      '%true, %false, %null (%null for an unknown value); a value of another type than its ' +
      'field is written <type> value, e.g. <string> "n/a".',
  );
  return `${parts.join('\n\n')}\n`;
}
