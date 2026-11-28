import { detectNames, detectPatterns } from './patterns';
import type { CustomTerm, Entity, EntityType } from './types';

/** token ("[PERSON_1]") -> real value. Lives in memory on the device only. */
export type Vault = Record<string, string>;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const TOKEN_RE = /\[([A-Z]+)_(\d+)\]/g;

/** `existing`: an earlier vault to keep numbering from (a chat tab masks many prompts). Returned vault includes it. */
export function mask(text: string, entities: Entity[], existing: Vault = {}): { masked: string; vault: Vault } {
  const vault: Vault = { ...existing };
  const values = entities.filter((e) => e.enabled && e.value).sort((a, b) => b.value.length - a.value.length);
  if (!values.length) return { masked: text, vault };
  const typeOf = new Map(values.map((e) => [e.value, e.type] as const));
  const tokenOf = new Map<string, string>(Object.entries(existing).map(([tok, v]) => [v, tok]));
  const counters: Partial<Record<EntityType, number>> = {};
  for (const tok of Object.keys(existing)) {
    const [, type, n] = /^\[([A-Z]+)_(\d+)\]$/.exec(tok) ?? [];
    if (type) counters[type as EntityType] = Math.max(counters[type as EntityType] ?? 0, +n);
  }
  // Longest values first in the alternation, so "Jordan Ellis" wins over "Jordan".
  const re = new RegExp(values.map((e) => escapeRe(e.value)).join('|'), 'g');
  const masked = text.replace(re, (v) => {
    let tok = tokenOf.get(v);
    if (!tok) {
      const type = typeOf.get(v)!;
      counters[type] = (counters[type] ?? 0) + 1;
      tok = `[${type}_${counters[type]}]`;
      tokenOf.set(v, tok);
      vault[tok] = v;
    }
    return tok;
  });
  return { masked, vault };
}

export interface Part {
  text: string;
  restored: boolean;
}

/** Splits a reply into plain text and restored values, for highlighting. */
export function restoreParts(text: string, vault: Vault): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const real = vault[m[0]];
    if (real === undefined) continue;
    if (m.index! > last) parts.push({ text: text.slice(last, m.index), restored: false });
    parts.push({ text: real, restored: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), restored: false });
  return parts;
}

export function restore(text: string, vault: Vault): { text: string; count: number } {
  const parts = restoreParts(text, vault);
  return { text: parts.map((p) => p.text).join(''), count: parts.filter((p) => p.restored).length };
}

/** Last line of defence before anything goes to the cloud. */
export function assertMasked(masked: string, entities: Entity[]): void {
  for (const e of entities) {
    if (e.enabled && e.value && masked.includes(e.value)) {
      throw new Error(`maskr: refusing to send, a ${e.type} value is still in the text`);
    }
  }
}

/**
 * Everything in `text` that would leave the device if it were sent now: enabled review items, plus anything the
 * patterns or name check still find. Items the user unticked in review are allowed. Empty = safe to send.
 */
export function leaks(text: string, entities: Entity[], terms: CustomTerm[] = []): Entity[] {
  const allowed = new Set(entities.filter((e) => !e.enabled).map((e) => e.value));
  return [
    ...entities.filter((e) => e.enabled && e.value && text.includes(e.value)),
    ...[...detectPatterns(text, terms), ...detectNames(text)].filter((e) => !allowed.has(e.value)),
  ];
}
