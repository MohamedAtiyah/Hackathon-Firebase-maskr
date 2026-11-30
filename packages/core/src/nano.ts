import { ENTITY_TYPES, type Entity, type EntityType, type Policy } from './types';

/** JSON Schema passed to Gemini Nano as responseConstraint. */
export const DETECTION_SCHEMA = {
  type: 'object',
  properties: {
    entities: {
      type: 'array',
      items: {
        type: 'object',
        properties: { type: { type: 'string', enum: [...ENTITY_TYPES] }, value: { type: 'string' } },
        required: ['type', 'value'],
      },
    },
    risk: { type: 'number' },
    reason: { type: 'string' },
  },
  required: ['entities', 'risk', 'reason'],
} as const;

const PROMPTS: Record<string, (types: string, text: string) => string> = {
  v1: (types, text) => `You are a privacy filter. Find every sensitive item in the TEXT.
Allowed types: ${types}.
PERSON = people's names. ID = employee, passport, account or national ID numbers. MONEY = salaries and amounts.
HEALTH = medical conditions, injuries, treatments. PLACE = towns, cities, addresses. CODENAME = internal project or team names.
List EVERY person's name, including managers, colleagues and family members, and every health detail (injuries, surgeries, conditions).
Copy each value exactly as it appears in the TEXT, including currency symbols.
Then give "risk" from 0 to 100: how likely the text could still identify a real person AFTER every item is replaced by a placeholder
(think: rare circumstances, events, dates, small places, combinations of facts). Give a one-sentence "reason".
Reply only with JSON: {"entities":[{"type":"...","value":"..."}],"risk":0,"reason":"..."}.

TEXT:
"""${text}"""`,
};

export function buildDetectionPrompt(text: string, policy: Policy): string {
  const p = PROMPTS[policy.detection_prompt_version] ?? PROMPTS.v1;
  return p(policy.entity_types_enabled.join(', '), text);
}

export interface Detection {
  entities: Entity[];
  risk: number;
  reason: string;
}

/** Validates Nano's JSON. Drops values not found verbatim in the text (hallucinations) and disabled types. */
export function parseDetection(raw: string, text: string, enabled: EntityType[]): Detection {
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.entities)) throw new Error('maskr: bad detection JSON');
  const risk = Number(data.risk);
  const entities: Entity[] = data.entities
    .filter((e: any) => e && typeof e.value === 'string' && e.value.trim().length > 1 && enabled.includes(e.type))
    .map((e: any) => ({ type: e.type, value: e.value.trim(), source: 'nano' as const, enabled: true }))
    .filter((e: Entity) => text.includes(e.value));
  return {
    entities,
    risk: Number.isFinite(risk) ? Math.max(0, Math.min(100, Math.round(risk))) : 50,
    reason: typeof data.reason === 'string' ? data.reason : '',
  };
}
