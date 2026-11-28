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

chrome.runtime.onMessage.addListener((msg: Req & { to?: string }, _sender, reply) => {
  if (msg.to) return false; // meant for the offscreen document
  (async () => {
    switch (msg.kind) {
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
