import type { Analysis, Answer, NanoStatus, Policy } from '@maskr/core';

/** Messages to the background worker (from content script and popup). */
export type Req =
  /** `policy`: team policy merged with the active rule profile, from the content script. */
  | { kind: 'analyze'; text: string; policy?: Policy }
  | { kind: 'answerLocal'; text: string }
  | { kind: 'status' }
  | { kind: 'stats'; delta: Record<string, number> }
  | { kind: 'signIn' }
  | { kind: 'handoff'; data: Handoff }
  | { kind: 'takeHandoff'; id: string };

/**
 * One chat turn handed to the workspace. Masked text plus the vault for this tab: it travels extension → workspace page
 * through chrome.storage.session and postMessage, never through a URL, and is deleted once taken.
 */
export interface Handoff {
  masked: string;
  /** The site's reply, re-masked with the vault. */
  reply?: string;
  vault: Record<string, string>;
  site: string;
  risk: number;
  sent: boolean;
  profileId: string | null;
}

export interface StatusRes {
  nano: NanoStatus;
  policy: Policy;
  syncedAt: number | null;
  user: string | null;
}
export type AnalyzeRes = Analysis;
export type AnswerRes = Answer | { error: string };

export interface Settings {
  protection: boolean;
  sites: Record<string, boolean>;
}
export const DEFAULT_SETTINGS: Settings = { protection: true, sites: {} };
export const siteOn = (s: Settings, host: string) => s.protection && s.sites[host] !== false;

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}

export const todayKey = () => `stats:${new Date().toISOString().slice(0, 10)}`;
