import type { Req } from './msg';
import { todayKey } from './msg';

// The service worker can't run the Prompt API (not in workers), so Firebase + Gemini Nano live in an offscreen document.
let creating: Promise<void> | null = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  creating ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.DOM_PARSER],
    justification: 'Runs Firebase AI Logic and Gemini Nano on-device for redaction.',
  }).finally(() => (creating = null));
  await creating;
}

const toOffscreen = async (msg: object) => {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ ...msg, to: 'offscreen' });
};

async function bumpLocalStats(delta: Record<string, number>) {
  const key = todayKey();
  const cur: Record<string, number> = ((await chrome.storage.local.get(key))[key] as Record<string, number>) ?? {};
  for (const [k, v] of Object.entries(delta)) cur[k] = (cur[k] ?? 0) + v;
  await chrome.storage.local.set({ [key]: cur });
}

const WEB = (import.meta.env.VITE_WEB_URL || 'http://localhost:5173').replace(/#.*$/, '').replace(/\/+$/, '');
const WEB_ORIGIN = new URL(WEB).origin;

chrome.runtime.onMessage.addListener((msg: Req & { to?: string }, sender, reply) => {
  if (msg.to) return false; // meant for the offscreen document
  (async () => {
    switch (msg.kind) {
      case 'handoff': {
        const id = crypto.randomUUID();
        await chrome.storage.session.set({ [`handoff:${id}`]: msg.data });
        await chrome.tabs.create({ url: `${WEB}/#/composer/import/${id}` });
        return { ok: true };
      }
      case 'takeHandoff': {
        // Only the workspace page's bridge may take a hand-off, and only once.
        if (sender.origin !== WEB_ORIGIN) return { error: 'not the workspace' };
        const key = `handoff:${msg.id}`;
        const data = (await chrome.storage.session.get(key))[key];
        await chrome.storage.session.remove(key);
        return data ?? { error: 'not found' };
      }
      case 'stats':
        await bumpLocalStats(msg.delta);
        return toOffscreen(msg);
      case 'signIn': {
        const { token } = await chrome.identity.getAuthToken({ interactive: true });
        return toOffscreen({ kind: 'auth', token });
      }
      default:
        return toOffscreen(msg);
    }
  })().then(reply, (e) => reply({ error: String(e?.message ?? e) }));
  return true;
});
