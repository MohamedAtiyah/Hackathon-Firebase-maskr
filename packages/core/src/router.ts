import type { Entity, EntityType, Route, UserMode } from './types';

export interface RouteDecision {
  route: Route;
  reason: 'user_device' | 'user_cloud' | 'above_threshold' | 'within_threshold' | 'forced';
}

/** Auto mode: risk above the threshold stays on device; at or below goes to the cloud, masked. */
/** `forced`: the text holds a type the policy keeps on device (see isForced). Beats the user's choice. */
export function decideRoute(risk: number, threshold: number, mode: UserMode = 'auto', forced = false): RouteDecision {
  if (forced) return { route: 'device', reason: 'forced' };
  if (mode === 'device') return { route: 'device', reason: 'user_device' };
  if (mode === 'cloud') return { route: 'cloud', reason: 'user_cloud' };
  return risk > threshold ? { route: 'device', reason: 'above_threshold' } : { route: 'cloud', reason: 'within_threshold' };
}

const WEIGHTS: Record<EntityType, number> = {
  PERSON: 15, EMAIL: 10, PHONE: 10, ID: 20, MONEY: 5, HEALTH: 25, PLACE: 10, CODENAME: 5,
};

/** Used only when Gemini Nano is unavailable ("Patterns only"). */
export function heuristicRisk(entities: Entity[]): number {
  return Math.min(100, entities.filter((e) => e.enabled).reduce((s, e) => s + WEIGHTS[e.type], 0));
}

export type RiskLevel = 'low' | 'medium' | 'high';
export const riskLevel = (risk: number, threshold: number): RiskLevel =>
  risk > threshold ? 'high' : risk >= threshold / 2 ? 'medium' : 'low';
