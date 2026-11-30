export const ENTITY_TYPES = ['PERSON', 'EMAIL', 'PHONE', 'ID', 'MONEY', 'HEALTH', 'PLACE', 'CODENAME'] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export type EntitySource = 'nano' | 'pattern' | 'custom' | 'manual';

/** One sensitive value. Masking replaces every occurrence of `value`. */
export interface Entity {
  type: EntityType;
  value: string;
  source: EntitySource;
  enabled: boolean;
}

export interface CustomTerm {
  term: string;
  type: EntityType;
}

export interface Policy {
  name: string;
  risk_threshold: number;
  entity_types_enabled: EntityType[];
  custom_terms: CustomTerm[];
  detection_prompt_version: string;
  cloud_model: string;
  /** Any detected item of these types keeps the prompt on the device. */
  forced_on_device_types?: EntityType[];
  /** Shown in the extension and workspace when set. */
  banner?: string;
  updatedAt?: number;
}

export const DEFAULT_POLICY: Policy = {
  name: 'Default policy',
  risk_threshold: 70,
  entity_types_enabled: [...ENTITY_TYPES],
  custom_terms: [],
  detection_prompt_version: 'v1',
  cloud_model: 'gemini-3.5-flash-lite',
};

export type Route = 'device' | 'cloud';
export type UserMode = 'auto' | 'device' | 'cloud';
export type InferenceSourceLabel = 'ON_DEVICE' | 'IN_CLOUD';
