import type { Policy, Profile } from '@maskr/core';
import type { User } from 'firebase/auth';
import { createContext, useContext } from 'react';
import type { Session } from './store';

export interface Ctx {
  user: User | null | undefined;
  role: 'admin' | 'member' | null;
  team: Policy;
  setTeam: (p: Policy) => void;
  profiles: Profile[];
  sessions: Session[];
  /** Team policy merged with a profile: what Maskr actually runs with. */
  policyFor: (profileId: string) => Policy;
}
export const AppCtx = createContext<Ctx>(null!);
export const useApp = () => useContext(AppCtx);
