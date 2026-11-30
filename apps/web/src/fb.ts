import { createEngine } from '@maskr/core/ai';
import { initFirebase } from '@maskr/core/firebase';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';

export const { app, db } = initFirebase();
export const engine = createEngine(app);
export const auth = getAuth(app);
export const signIn = () => signInWithPopup(auth, new GoogleAuthProvider());
export const logOut = () => signOut(auth);

import type { Profile } from '@maskr/core';
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import type { Session } from './store';

/** Counts and metadata only: no prompt, reply, title or values (Firestore rules enforce the key list). */
export function syncSession(s: Session) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  setDoc(doc(db, 'users', uid, 'sessions', s.id), {
    kind: s.kind, createdAt: s.createdAt, profileId: s.profileId, route: s.route, riskScore: s.risk,
    countsByType: s.counts, sentToCloudCount: s.route === 'cloud' ? s.masked : 0, leakFlag: s.unmaskedSent > 0,
    model: s.model, updatedAt: serverTimestamp(),
  }).catch((e) => console.warn('maskr: session counts not synced', e));
}

export async function pullProfiles(): Promise<Profile[] | null> {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const snap = await getDocs(collection(db, 'users', uid, 'profiles'));
  return snap.docs.map((d) => d.data() as Profile);
}
export function pushProfile(p: Profile) {
  const uid = auth.currentUser?.uid;
  if (uid) setDoc(doc(db, 'users', uid, 'profiles', p.id), p).catch((e) => console.warn('maskr: profile not synced', e));
}
export function removeProfile(id: string) {
  const uid = auth.currentUser?.uid;
  if (uid) deleteDoc(doc(db, 'users', uid, 'profiles', id)).catch((e) => console.warn('maskr: profile not removed', e));
}
