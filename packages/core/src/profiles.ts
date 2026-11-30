import { ENTITY_TYPES, type CustomTerm, type Entity, type EntityType, type Policy } from './types';

/** A named rule set for one kind of task. */
export interface Profile {
  id: string;
  name: string;
  /** Lucide icon name. */
  icon: string;
  color: string;
  entities: EntityType[];
  customTerms: CustomTerm[];
  threshold: number;
  forcedOnDevice: EntityType[];
  banner?: string;
  trigger?: string;
  preset?: boolean;
}

export const PRESET_PROFILES: Profile[] = [
  {
    id: 'pm', name: 'Project management', icon: 'kanban', color: '#7C6CF0', trigger: '/pm', preset: true,
    entities: ['CODENAME', 'MONEY', 'PERSON'], customTerms: [{ term: 'Project Falcon', type: 'CODENAME' }],
    threshold: 75, forcedOnDevice: [],
  },
  {
    id: 'email', name: 'Email', icon: 'mail', color: '#5CC8B8', trigger: '/email', preset: true,
    entities: ['PERSON', 'EMAIL', 'PHONE', 'PLACE'], customTerms: [], threshold: 70, forcedOnDevice: [],
  },
  {
    id: 'hr', name: 'HR', icon: 'users', color: '#E8907A', trigger: '/hr', preset: true,
    entities: ['PERSON', 'ID', 'MONEY', 'HEALTH', 'PLACE'], customTerms: [], threshold: 50, forcedOnDevice: ['HEALTH', 'ID'],
    banner: 'HR rules: health details and employee IDs never leave this device.',
  },
];

/**
 * The policy Maskr runs with. Stricter wins, so a profile can add to what the team masks but never remove from it:
 * entity types, custom terms and forced types are unions, the threshold is the lower one.
 */
export function applyProfile(team: Policy, p: Profile | null | undefined): Policy {
  if (!p) return team;
  const union = <T>(a: T[], b: T[]) => [...new Set([...a, ...b])];
  const terms = new Map<string, CustomTerm>([...team.custom_terms, ...p.customTerms].map((c) => [c.term.toLowerCase(), c]));
  return {
    ...team,
    name: p.name,
    risk_threshold: Math.min(team.risk_threshold, p.threshold),
    entity_types_enabled: ENTITY_TYPES.filter((t) => union(team.entity_types_enabled, p.entities).includes(t)),
    custom_terms: [...terms.values()],
    forced_on_device_types: union(team.forced_on_device_types ?? [], p.forcedOnDevice),
  };
}

/** True when the text holds a type the policy keeps on the device. Unticked items count too: they're still in the text. */
export const isForced = (entities: Entity[], policy: Policy) =>
  entities.some((e) => policy.forced_on_device_types?.includes(e.type));

/** "/pm Draft…" or "use project management rules: Draft…" → the profile and the text without the trigger. */
export function parseTrigger(text: string, profiles: Profile[] = PRESET_PROFILES): { profile: Profile | null; text: string } {
  const lead = text.match(/^\s*/)![0].length;
  for (const p of profiles) {
    const words = [p.trigger, `use ${p.name.toLowerCase()} rules`].filter(Boolean) as string[];
    for (const w of words) {
      const rest = text.slice(lead);
      if (rest.toLowerCase().startsWith(w.toLowerCase()) && /^(\s|[:,.]|$)/.test(rest.slice(w.length))) {
        return { profile: p, text: rest.slice(w.length).replace(/^[\s:,.]+/, '') };
      }
    }
  }
  return { profile: null, text };
}
