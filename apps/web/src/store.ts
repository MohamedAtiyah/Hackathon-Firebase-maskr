import { PRESET_PROFILES, type EntityType, type Profile, type Route, type Vault } from '@maskr/core';

/**
 * One composer or document run. Masked text only: real values are never stored here.
 * Kept in IndexedDB on this device; only the counts are synced to Firestore.
 */
export interface Session {
  id: string;
  kind: 'composer' | 'document';
  createdAt: number;
  title: string;
  profileId: string;
  route: Route;
  risk: number;
  model: string | null;
  counts: Partial<Record<EntityType, number>>;
  masked: number;
  left: number;
  forced: boolean;
  /** Enabled items still present in what went to the cloud. Computed from the text that was sent; must be 0. */
  unmaskedSent: number;
  maskedPrompt: string;
  maskedReply?: string;
  fileName?: string;
  timeline: { step: 'detected' | 'reviewed' | 'sent' | 'kept' | 'replied' | 'restored' | 'exported'; at: number }[];
}

const dbp = new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open('maskr', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('sessions', { keyPath: 'id' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function req<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const s = (await dbp).transaction('sessions', mode).objectStore('sessions');
  return new Promise((res, rej) => { const r = fn(s); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

const listeners = new Set<() => void>();
export const onSessions = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
const changed = () => listeners.forEach((f) => f());

export const listSessions = async () => (await req<Session[]>('readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
export const getSession = (id: string) => req<Session | undefined>('readonly', (s) => s.get(id));
export const putSession = async (x: Session) => { await req('readwrite', (s) => s.put(x)); changed(); };
export const deleteSession = async (id: string) => { await req('readwrite', (s) => s.delete(id)); dropVault(id); changed(); };
export const clearSessions = async () => { await req('readwrite', (s) => s.clear()); clearVaults(); changed(); };

// Vault: token -> real value. sessionStorage only, so it dies with the tab.
const VK = 'maskr.vault.';
export const saveVault = (id: string, v: Vault) => sessionStorage.setItem(VK + id, JSON.stringify(v));
export const loadVault = (id: string): Vault | null => JSON.parse(sessionStorage.getItem(VK + id) ?? 'null');
export const dropVault = (id: string) => sessionStorage.removeItem(VK + id);
export const clearVaults = () => Object.keys(sessionStorage).filter((k) => k.startsWith(VK)).forEach((k) => sessionStorage.removeItem(k));

// Profiles: presets plus the user's own, in localStorage (and Firestore when signed in, see fb.ts).
const PK = 'maskr.profiles';
export const customProfiles = (): Profile[] => JSON.parse(localStorage.getItem(PK) ?? '[]');
export const allProfiles = (): Profile[] => [...PRESET_PROFILES, ...customProfiles()];
export function saveProfiles(list: Profile[]) { localStorage.setItem(PK, JSON.stringify(list)); changed(); }
export const lastProfile = () => localStorage.getItem('maskr.lastProfile') ?? 'pm';
export const setLastProfile = (id: string) => localStorage.setItem('maskr.lastProfile', id);

export const newId = () => crypto.randomUUID().slice(0, 8);
/** Sidebar title: first words of the masked text. */
export const titleOf = (masked: string) => masked.replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ').slice(0, 48) || 'Untitled';
