import { createEngine } from '@maskr/core/ai';
import { initFirebase } from '@maskr/core/firebase';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';

export const { app, db } = initFirebase();
export const engine = createEngine(app);
export const auth = getAuth(app);
export const signIn = () => signInWithPopup(auth, new GoogleAuthProvider());
export const logOut = () => signOut(auth);
