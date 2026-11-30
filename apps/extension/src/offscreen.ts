import { analyze, DEFAULT_POLICY, type Policy } from '@maskr/core';
import { createEngine } from '@maskr/core/ai';
import { ensureTeam, initFirebase, loadPolicy, recordStats } from '@maskr/core/firebase';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithCredential } from 'firebase/auth/web-extension';
import type { StatusRes } from './msg';

const { app, db } = initFirebase({ extension: true });
const engine = createEngine(app, { extension: true });
const auth = getAuth(app);
let policy: Policy = DEFAULT_POLICY;
let syncedAt: number | null = null;

async function sync() {
  policy = await loadPolicy(app, auth.currentUser ? db : null);
  syncedAt = Date.now();
}
onAuthStateChanged(auth, async (u) => {
  if (u) await ensureTeam(db, u.uid).catch((e) => console.warn('maskr: team', e));
  await sync();
});
setInterval(sync, 10 * 60 * 1000);

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.to !== 'offscreen') return false;
  (async () => {
    switch (msg.kind) {
      case 'analyze':
        return analyze(msg.text, msg.policy ?? policy, engine);
      case 'answerLocal':
        if ((await engine.nanoStatus()) !== 'available') return { error: 'nano_unavailable' };
        return engine.answerOnDevice(msg.text);
      case 'status':
        return { nano: await engine.nanoStatus().catch(() => 'unavailable'), policy, syncedAt, user: auth.currentUser?.email ?? null } satisfies StatusRes;
      case 'stats':
        if (auth.currentUser) await recordStats(db, msg.delta);
        return { ok: true };
      case 'auth':
        await signInWithCredential(auth, GoogleAuthProvider.credential(null, msg.token));
        await sync();
        return { ok: true };
    }
  })().then(reply, (e) => reply({ error: String(e?.message ?? e) }));
  return true;
});
