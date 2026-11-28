import en from './i18n/en.json';

// shortcut: English only; add es.json / ar.json here and pick by navigator.language when translated.
const dict: Record<string, string> = en;

export function t(key: string, vars: Record<string, string | number> = {}): string {
  return (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
