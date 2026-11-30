import type { CustomTerm, Entity, EntityType } from './types';

export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = +digits[digits.length - 1 - i];
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

export function ibanValid(raw: string): boolean {
  const s = raw.replace(/\s+/g, '').toUpperCase();
  if (s.length < 15 || s.length > 34) return false;
  const moved = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of moved) rem = (rem * 10 + +ch) % 97;
  return rem === 1;
}

interface Detector {
  type: EntityType;
  re: RegExp;
  check?: (m: string) => boolean;
}

// Order is priority: earlier detectors win when matches overlap.
const DETECTORS: Detector[] = [
  { type: 'EMAIL', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { type: 'ID', re: /\b784-\d{4}-\d{7}-\d\b/g }, // Emirates ID
  { type: 'ID', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, check: ibanValid },
  { type: 'ID', re: /\b(?:\d[ -]?){12,18}\d\b/g, check: (m) => luhn(m.replace(/\D/g, '')) }, // cards
  { type: 'ID', re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g }, // US SSN
  { type: 'PHONE', re: /\+1[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g },
  { type: 'PHONE', re: /\+971[\s-]?\d{1,2}[\s-]?\d{3}[\s-]?\d{4}\b/g },
  { type: 'PHONE', re: /(?<![\w-])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g },
  {
    type: 'MONEY',
    re: /(?:[$€£]|\b(?:USD|AED|EUR|GBP) ?)\d{1,3}(?:,\d{3})*(?:\.\d+)?(?: ?[kKmM]\b)?|\b\d{1,3}(?:,\d{3})*(?:\.\d+)? ?(?:USD|AED|EUR|GBP|dollars|dirhams)\b/g,
  },
  { type: 'ID', re: /\b[A-Z]{1,4}-?\d{5,}\b/g }, // employee IDs, passports (EMP-48213, X4419027)
  {
    // shortcut: a fixed list of common health terms as a floor under Nano; Nano covers the long tail.
    type: 'HEALTH',
    re: /\b(?:(?:knee|back|hip|heart|shoulder|brain|spinal|eye|dental|neck|wrist|ankle)\s+)?(?:surgery|injury|cancer|diabetes|pregnan(?:t|cy)|depression|anxiety|HIV|chemotherapy|diagnosis|illness|disability|rehab(?:ilitation)?|sick leave|mental health|miscarriage|stroke|seizures?|epilepsy|asthma|PTSD|ADHD|autism|dementia)\b/gi,
  },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Span {
  start: number;
  end: number;
  type: EntityType;
  source: Entity['source'];
}

/** Regex + custom-term detection. Runs anywhere, needs no model. */
export function detectPatterns(text: string, customTerms: CustomTerm[] = []): Entity[] {
  const spans: Span[] = [];
  const taken = (s: number, e: number) => spans.some((x) => s < x.end && e > x.start);
  const add = (start: number, end: number, type: EntityType, source: Span['source']) => {
    if (!taken(start, end)) spans.push({ start, end, type, source });
  };
  // Team terms first: an admin's CODENAME beats a generic pattern.
  for (const { term, type } of customTerms) {
    if (!term.trim()) continue;
    const re = new RegExp(`(?<!\\w)${escapeRe(term.trim())}(?!\\w)`, 'gi');
    for (const m of text.matchAll(re)) add(m.index!, m.index! + m[0].length, type, 'custom');
  }
  for (const d of DETECTORS) {
    for (const m of text.matchAll(d.re)) {
      if (d.check && !d.check(m[0])) continue;
      add(m.index!, m.index! + m[0].length, d.type, 'pattern');
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return dedupe(spans.map((s) => ({ type: s.type, value: text.slice(s.start, s.end), source: s.source, enabled: true })));
}

/** One entity per value; the first one listed wins. */
export function dedupe(entities: Entity[]): Entity[] {
  const seen = new Set<string>();
  return entities.filter((e) => !seen.has(e.value) && seen.add(e.value));
}

// Words that start capitalised pairs but aren't part of a name ("Dear Jordan Ellis", "In March").
const NOT_NAME = new Set(
  ('The This That These Those Dear Hi Hello Hey Draft Summarize Summarise Write Please Thanks Thank Project Team ' +
    'Mr Mrs Ms Miss Dr Prof Sir Madam And But Or If When Then His Her Their Our My Your In On At For From To With By Of ' +
    'About After Before Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June ' +
    'July August September October November December').split(' '),
);

/**
 * Capitalised word pairs ("Priya Shah") as PERSON candidates, a safety net for names Nano misses.
 * shortcut: also catches places like "Santa Rosa" as PERSON; the review step lets the user untick them.
 */
export function detectNames(text: string): Entity[] {
  const out: Entity[] = [];
  for (const m of text.matchAll(/\b[A-Z][a-z]+(?:[ -][A-Z][a-z]+)+\b/g)) {
    const words = m[0].split(/(?=[ -])/);
    while (words.length && NOT_NAME.has(words[0].trim().replace(/^-/, ''))) words.shift();
    const value = words.join('').trim().replace(/^-/, '');
    if (value.includes(' ') || value.includes('-')) out.push({ type: 'PERSON', value, source: 'pattern', enabled: true });
  }
  return dedupe(out);
}

/**
 * Drops an item whose every occurrence sits inside a longer item ("72,400" inside "$72,400"), so one value isn't
 * listed twice. A standalone occurrence keeps it ("Jordan agreed" keeps "Jordan" next to "Jordan Ellis").
 */
export function dropCovered(entities: Entity[], text: string): Entity[] {
  const spans = (v: string) => [...text.matchAll(new RegExp(escapeRe(v), 'g'))].map((m) => [m.index!, m.index! + v.length]);
  return entities.filter((e) => {
    const longer = entities.filter((o) => o.value.length > e.value.length && o.value.includes(e.value)).flatMap((o) => spans(o.value));
    const own = spans(e.value);
    return !own.length || !own.every(([s, end]) => longer.some(([ls, le]) => s >= ls && end <= le));
  });
}
