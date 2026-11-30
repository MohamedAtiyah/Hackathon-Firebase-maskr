import { assertMasked, mask, restoreParts, type Part, type Vault } from './mask';
import type { Detection } from './nano';
import { dedupe, detectNames, detectPatterns, dropCovered } from './patterns';
import { isForced } from './profiles';
import { decideRoute, heuristicRisk, type RouteDecision } from './router';
import { ENTITY_TYPES, type Entity, type InferenceSourceLabel, type Policy, type UserMode } from './types';

export type NanoStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface Answer {
  text: string;
  source: InferenceSourceLabel;
}

/** What the pipeline needs from the AI layer. Real one: ai.ts (Firebase AI Logic). Tests pass fakes. */
export interface Engine {
  nanoStatus(): Promise<NanoStatus>;
  /** ONLY_ON_DEVICE. Sees raw text. */
  detect(text: string, policy: Policy): Promise<Detection>;
  /** ONLY_ON_DEVICE. Sees raw text. */
  answerOnDevice(prompt: string): Promise<Answer>;
  /** PREFER_IN_CLOUD. Only ever called with masked text. */
  answerCloud(maskedPrompt: string, policy: Policy): Promise<Answer>;
}

export interface Analysis {
  entities: Entity[];
  risk: number;
  reason: string;
  detector: 'nano' | 'patterns';
}

// Nano can read a placeholder as a name ("PERSON_1"), which would wrap it twice: [[PERSON_1]].
const PLACEHOLDER = new RegExp(`\\b(?:${ENTITY_TYPES.join('|')})_\\d+\\b`);

export async function analyze(text: string, policy: Policy, engine: Engine): Promise<Analysis> {
  const patterns = detectPatterns(text, policy.custom_terms);
  const allowed = (e: Entity) => !PLACEHOLDER.test(e.value) && (policy.entity_types_enabled.includes(e.type) || e.source === 'custom');
  let nano: Detection | null = null;
  if ((await engine.nanoStatus().catch(() => 'unavailable')) === 'available') {
    nano = await engine.detect(text, policy).catch((err) => (console.warn('maskr: Nano detection failed', err), null));
  }
  // Name check goes last so Nano's types (e.g. PLACE) win over its PERSON guesses.
  const entities = dropCovered(dedupe([...patterns, ...(nano?.entities ?? []), ...detectNames(text)]).filter(allowed), text);
  if (!nano) return { entities, risk: heuristicRisk(entities), reason: '', detector: 'patterns' };
  return { entities, risk: nano.risk, reason: nano.reason, detector: 'nano' };
}

export interface RunResult {
  decision: RouteDecision;
  /** What the cloud saw. null when the prompt stayed on the device. */
  cloudSaw: string | null;
  vault: Vault;
  answer: Answer | null;
  parts: Part[];
  restoredCount: number;
  error?: 'nano_unavailable';
}

/** Runs one prompt after the user reviewed `entities`. Never sends unmasked text to the cloud. */
export async function run(
  text: string,
  analysis: Analysis,
  entities: Entity[],
  policy: Policy,
  mode: UserMode,
  engine: Engine,
): Promise<RunResult> {
  const decision = decideRoute(analysis.risk, policy.risk_threshold, mode, isForced(entities, policy));
  if (decision.route === 'device') {
    if ((await engine.nanoStatus().catch(() => 'unavailable')) !== 'available') {
      return { decision, cloudSaw: null, vault: {}, answer: null, parts: [], restoredCount: 0, error: 'nano_unavailable' };
    }
    const answer = await engine.answerOnDevice(text);
    return { decision, cloudSaw: null, vault: {}, answer, parts: [{ text: answer.text, restored: false }], restoredCount: 0 };
  }
  const { masked, vault } = mask(text, entities);
  assertMasked(masked, entities);
  const answer = await engine.answerCloud(
    `${masked}\n\n(Placeholders like [PERSON_1] stand for private values. Keep every placeholder exactly as written in your reply.)`,
    policy,
  );
  const parts = restoreParts(answer.text, vault);
  return { decision, cloudSaw: masked, vault, answer, parts, restoredCount: parts.filter((p) => p.restored).length };
}

/** Firestore stats payload: counts and entity types only. */
export function statsDelta(entities: Entity[], route: 'device' | 'cloud'): Record<string, number> {
  const delta: Record<string, number> = { prompts: 1, [route === 'device' ? 'keptOnDevice' : 'sentCloud']: 1 };
  const enabled = entities.filter((e) => e.enabled);
  if (route === 'cloud') delta.masked = enabled.length;
  for (const e of enabled) delta[e.type] = (delta[e.type] ?? 0) + 1;
  return delta;
}
