// Runs on the Maskr workspace page only. Passes a hand-off from the extension to the page on request.
// The page asks with its id; each id is fetched once (the background deletes it when taken).
const asked = new Set<string>();
addEventListener('message', async (e) => {
  if (e.source !== window || e.data?.maskr !== 'want' || typeof e.data.id !== 'string' || asked.has(e.data.id)) return;
  asked.add(e.data.id);
  const data = await chrome.runtime.sendMessage({ kind: 'takeHandoff', id: e.data.id }).catch((err) => ({ error: String(err) }));
  window.postMessage({ maskr: 'handoff', id: e.data.id, data }, location.origin);
});
document.documentElement.dataset.maskrBridge = '1';
