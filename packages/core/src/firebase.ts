import { initializeApp, type FirebaseApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { doc, getDoc, getFirestore, increment, serverTimestamp, setDoc, updateDoc, arrayUnion, type Firestore } from 'firebase/firestore';
import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';
import { DEFAULT_POLICY, type Policy } from './types';

const env = import.meta.env;
export const TEAM_ID: string = env.VITE_TEAM_ID || 'demo';

export function initFirebase({ extension = false } = {}): { app: FirebaseApp; db: Firestore } {
  const app = initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  });
  const debug = env.VITE_APPCHECK_DEBUG_TOKEN;
  if (debug) (self as any).FIREBASE_APPCHECK_DEBUG_TOKEN = debug === 'true' ? true : debug;
  initializeAppCheck(app, {
    // MV3 can't load the remote reCAPTCHA script, so the extension relies on the debug token.
    provider: extension
      ? new CustomProvider({ getToken: () => Promise.reject(new Error('Set VITE_APPCHECK_DEBUG_TOKEN for the extension')) })
      : new ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_ENTERPRISE_KEY),
    isTokenAutoRefreshEnabled: true,
  });
  return { app, db: getFirestore(app) };
}

const policyRef = (db: Firestore, teamId: string) => doc(db, 'teams', teamId, 'policy', 'current');

/** Remote Config gives defaults per project; the admin-published Firestore doc overrides them. */
export async function loadPolicy(app: FirebaseApp, db: Firestore | null, teamId = TEAM_ID): Promise<Policy> {
  const policy: Policy = { ...DEFAULT_POLICY };
  try {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = 10 * 60 * 1000;
    rc.defaultConfig = {
      risk_threshold: DEFAULT_POLICY.risk_threshold,
      entity_types_enabled: JSON.stringify(DEFAULT_POLICY.entity_types_enabled),
      custom_terms: '[]',
      detection_prompt_version: DEFAULT_POLICY.detection_prompt_version,
      cloud_model: DEFAULT_POLICY.cloud_model,
    };
    await fetchAndActivate(rc).catch((e) => console.warn('maskr: Remote Config fetch failed, using defaults', e));
    policy.risk_threshold = getValue(rc, 'risk_threshold').asNumber();
    policy.entity_types_enabled = JSON.parse(getValue(rc, 'entity_types_enabled').asString());
    policy.custom_terms = JSON.parse(getValue(rc, 'custom_terms').asString());
    policy.detection_prompt_version = getValue(rc, 'detection_prompt_version').asString();
    policy.cloud_model = getValue(rc, 'cloud_model').asString();
    policy.name = 'Remote Config defaults';
  } catch (e) {
    console.warn('maskr: Remote Config unavailable', e);
  }
  if (db) {
    const snap = await getDoc(policyRef(db, teamId)).catch(() => null);
    if (snap?.exists()) {
      const d = snap.data();
      Object.assign(policy, { ...d, updatedAt: d.updatedAt?.toMillis?.() ?? undefined });
    }
  }
  return policy;
}

export async function publishPolicy(db: Firestore, policy: Policy, teamId = TEAM_ID): Promise<void> {
  const { updatedAt: _, ...rest } = policy;
  await setDoc(policyRef(db, teamId), { ...rest, updatedAt: serverTimestamp() });
}

export const today = () => new Date().toISOString().slice(0, 10);

/** Counters only. The payload comes from statsDelta(): numbers keyed by entity type, never text. */
export async function recordStats(db: Firestore, delta: Record<string, number>, teamId = TEAM_ID): Promise<void> {
  const data = Object.fromEntries(Object.entries(delta).map(([k, v]) => [k, increment(v)]));
  await setDoc(doc(db, 'teams', teamId, 'stats', today()), data, { merge: true });
}

export interface Team {
  name: string;
  admins: string[];
  members: string[];
}

/** First user to sign in creates the team as admin; later users join as members. */
export async function ensureTeam(db: Firestore, uid: string, teamId = TEAM_ID): Promise<{ team: Team; role: 'admin' | 'member' }> {
  const ref = doc(db, 'teams', teamId);
  const snap = await getDoc(ref).catch(() => null);
  if (!snap?.exists()) {
    const team = { name: 'Demo team', admins: [uid], members: [uid] };
    await setDoc(ref, team);
    return { team, role: 'admin' };
  }
  const team = snap.data() as Team;
  if (!team.members.includes(uid)) {
    await updateDoc(ref, { members: arrayUnion(uid) });
    team.members.push(uid);
  }
  return { team, role: team.admins.includes(uid) ? 'admin' : 'member' };
}
