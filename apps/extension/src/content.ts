import tokensCss from '@maskr/ui/tokens.css?inline';
import {
  applyProfile, decideRoute, dedupe, isForced, parseTrigger, PRESET_PROFILES, DEFAULT_POLICY, detectNames, dropCovered, detectPatterns, ENTITY_TYPES, heuristicRisk, leaks, mask, restoreParts, riskLevel, statsDelta, t, TOKEN_RE,
  type Analysis, type Entity, type EntityType, type Policy, type Vault,
} from '@maskr/core';
import { getSettings, siteOn, type AnswerRes, type Handoff, type Req, type StatusRes } from './msg';
import { SITES } from './sites';
import { guardedSubmit, type Editor } from './submit';

const HOST = location.hostname.replace(/^www\./, '');
const SITE = SITES[HOST];
/** token -> real value for this tab. Memory only: gone when the tab closes. */
let vault: Vault = {};
let policy: Policy = DEFAULT_POLICY;
let team: Policy = DEFAULT_POLICY;
/** Rule profile: a trigger or the panel picker sets it for this tab; otherwise the site's or the popup's default. */
let tabProfile: string | null = null;
let defaultProfile: string | null = null;
const activeProfile = () => PRESET_PROFILES.find((p) => p.id === (tabProfile ?? defaultProfile)) ?? null;
const applyRules = () => (policy = applyProfile(team, activeProfile()));
/** True only while Maskr itself clicks Send, synchronously inside submit(). */
let bypass = false;
let enabled = false;
/** While Maskr is checking or the review panel is open, every native send is blocked. */
let reviewing = false;
/**
 * Set when the site's state didn't follow Maskr's edit: the box may *show* masked text while the site would send the
 * original. Every send is blocked until the user pastes `lastMasked` themselves (a real paste the site always takes).
 */
let suspect = false;
let lastMasked = '';

// Logs counts and types only, never prompt text or values.
const log = (...a: unknown[]) => console.info('[maskr]', ...a);

/** Rejects on no reply, a non-object reply or a timeout, so callers always reach their fallback. */
function send<T>(msg: Req, ms = 15000): Promise<T> {
  return Promise.race([
    chrome.runtime.sendMessage(msg).then((res) => {
      if (!res || typeof res !== 'object') throw new Error(`no reply to ${msg.kind}`);
      return res as T;
    }),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${msg.kind} timed out`)), ms)),
  ]);
}

async function refresh() {
  enabled = siteOn(await getSettings(), HOST);
  const st = await send<StatusRes | { error: string }>({ kind: 'status' }).catch(() => null);
  if (st && !('error' in st)) team = st.policy;
  const { profileId, siteProfiles } = await chrome.storage.sync.get(['profileId', 'siteProfiles']);
  defaultProfile = (siteProfiles as Record<string, string> | undefined)?.[HOST] ?? (profileId as string | undefined) ?? null;
  applyRules();
}
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.kind === 'clearVault') { vault = {}; log('vault cleared'); }
});
chrome.storage.onChanged.addListener(refresh);

// ---------- prompt box ----------
const inputFrom = (node: EventTarget | null) => (node instanceof Element ? (node.closest(SITE.input) as HTMLElement | null) : null);
const visible = (el: Element) => el.getClientRects().length > 0;
const findInput = () =>
  inputFrom(document.activeElement) ?? ([...document.querySelectorAll<HTMLElement>(SITE.input)].find(visible) ?? null);
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const readText = (el: HTMLElement) => (el instanceof HTMLTextAreaElement ? el.value : el.innerText).trim();

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/**
 * Inserts `text` at the editor's selection through the editor's own paste handler (a synthetic paste with a
 * DataTransfer), the same path a real paste takes, so the editor's state, not just its DOM, gets the text.
 * Falls back to execCommand when the editor doesn't handle synthetic pastes.
 */
function insertAtSelection(el: HTMLElement, text: string) {
  if (el instanceof HTMLTextAreaElement) {
    const { selectionStart: a, selectionEnd: b, value } = el;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value.slice(0, a) + text + value.slice(b));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  // execCommand fires trusted beforeinput/input events the editor handles itself; never touch innerText/innerHTML.
  if (document.execCommand('insertText', false, text)) return;
  const dt = new DataTransfer();
  dt.setData('text/plain', text);
  const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  const target = (getSelection()?.anchorNode instanceof Node && el.contains(getSelection()!.anchorNode) ? getSelection()!.anchorNode! : el);
  bypass = true; // our own paste listener must let this one through
  try {
    (target instanceof Element ? target : target.parentElement ?? el).dispatchEvent(ev);
  } finally {
    bypass = false;
  }
}

async function selectAll(el: HTMLElement) {
  el.focus();
  if (el instanceof HTMLTextAreaElement) return el.select();
  const range = document.createRange();
  range.selectNodeContents(el);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(range);
  await frame(); // let the editor pick up the new selection (selectionchange) before editing it
}

/** Looked up fresh every time: sites re-render their send button. */
const liveSendButton = () => (SITE.send ? [...document.querySelectorAll<HTMLButtonElement>(SITE.send)].find(visible) : undefined);

function editorFor(el: HTMLElement): Editor {
  return {
    read: () => readText(el),
    async clear() {
      await selectAll(el);
      if (!document.execCommand('delete')) insertAtSelection(el, '');
    },
    async write(text) {
      await selectAll(el);
      insertAtSelection(el, text);
    },
    sendReady() {
      const btn = liveSendButton();
      return !!btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true';
    },
    submit() {
      const btn = liveSendButton();
      bypass = true;
      try {
        if (btn) btn.click();
        else el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      } finally {
        bypass = false;
      }
    },
  };
}

// Editors and the site's own state catch up asynchronously; two frames plus 300ms.
const settle = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))));

/** Patterns and the name check, right here in the page: instant, so the panel never waits on Nano to show items. */
function localAnalysis(text: string): Analysis {
  const entities = dropCovered(dedupe([...detectPatterns(text, policy.custom_terms), ...detectNames(text)]), text)
    .filter((e) => !TOKEN_ONLY.test(e.value) && (policy.entity_types_enabled.includes(e.type) || e.source === 'custom'));
  return { entities, risk: heuristicRisk(entities), reason: '', detector: 'patterns' };
}

/** Full check in the offscreen document (patterns + Gemini Nano). Nano can take a while on its first run. */
async function analyze(text: string): Promise<Analysis> {
  const t0 = performance.now();
  const res = await send<Analysis | { error: string }>({ kind: 'analyze', text, policy }, 45_000).catch((e) => ({ error: String(e) }));
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  if (!('error' in res)) {
    res.entities = res.entities.filter((e) => !TOKEN_ONLY.test(e.value)); // placeholders Maskr put there aren't new items
    log(`analyze: ${res.detector}, ${res.entities.length} items [${res.entities.map((e) => e.type)}], risk ${res.risk}, ${secs}s`);
    return res;
  }
  // Extension pages unreachable or too slow: still mask with patterns, never send raw.
  log(`analyze fell back to local patterns after ${secs}s:`, res.error);
  return localAnalysis(text);
}

/**
 * Shows the panel with the instant pattern matches while Nano checks, then merges Nano's items and risk in.
 * When patterns find nothing it waits for Nano, so a clean prompt can still go straight through.
 */
async function check(el: HTMLElement, text: string, onClean: (a: Analysis) => unknown) {
  const trig = useTrigger(text);
  const local = localAnalysis(trig.text);
  const full = analyze(trig.text);
  if (local.entities.length || trig.profile) return openPanel(el, text, local, full);
  const a = await full;
  // A trigger must be stripped, so the box always goes through the panel.
  if (!a.entities.length && route(a).route === 'cloud') return onClean(a);
  openPanel(el, text, a);
}

async function intercept(e: Event, el: HTMLElement) {
  if (bypass || !enabled) return;
  const text = readText(el);
  if (suspect) {
    // Even an empty-looking box: the site's state may still hold the original.
    e.preventDefault();
    e.stopImmediatePropagation();
    log(`send blocked (${e.type}): the site's state may still hold the original`);
    return showUnsafe();
  }
  if (!text) return;
  // Block first, decide later: nothing typed into the box leaves without passing the guard.
  e.preventDefault();
  e.stopImmediatePropagation();
  if (reviewing) {
    return log(`send blocked (${e.type}): review in progress`);
  }
  log(`submit intercepted (${e.type})`);
  await review(el);
}

/** Checks the editor's current text and opens the panel, or sends it as-is when it is provably clean. */
async function review(el: HTMLElement) {
  reviewing = true;
  chip(t('composer.analyzing'));
  const text = readText(el);
  await check(el, text, async (a) => {
    const result = SITE.send ? await guardedSubmit(editorFor(el), text, [], policy.custom_terms, settle) : 'mismatch';
    log(`clean prompt: ${result}`);
    if (result === 'sent') return done();
    openPanel(el, text, a);
  });
}

const TOKEN_ONLY = /^\[[A-Z]+_\d+\]$/;
const route = (a: Analysis) => decideRoute(a.risk, policy.risk_threshold, 'auto', isForced(a.entities, policy));

/** "/pm …" switches this tab to that profile. Returns the text without the trigger. */
function useTrigger(text: string) {
  const trig = parseTrigger(text);
  if (trig.profile) { tabProfile = trig.profile.id; applyRules(); log(`rules: ${trig.profile.name} (trigger)`); }
  return trig;
}

function done() {
  panelSeq++;
  reviewing = false;
  ui.replaceChildren();
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !SITE.send) return;
  const el = inputFrom(e.target);
  if (el) intercept(e, el);
}, true);

document.addEventListener('click', (e) => {
  if (!SITE.send || !(e.target instanceof Element) || !e.target.closest(SITE.send)) return;
  const el = findInput();
  if (el) intercept(e, el);
}, true);

// Belt and braces: a form submit that skipped the click/Enter paths.
document.addEventListener('submit', (e) => {
  const el = e.target instanceof HTMLFormElement ? (e.target.querySelector(SITE.input) as HTMLElement | null) : null;
  if (el) intercept(e, el);
}, true);

// Keystrokes and pastes inside Maskr's panel stay in the panel: the site never sees them, so it can't steal focus.
for (const type of ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste', 'copy', 'cut']) {
  window.addEventListener(type, (e) => { if (e.composedPath().includes(root)) e.stopPropagation(); }, true);
}

// A paste lands in the box as written; Maskr then checks the box and opens the panel. Only "Send masked" changes it.
// Window + capture so the first paste on a fresh page is seen before the site's own handlers.
window.addEventListener('paste', (e) => {
  if (bypass || !enabled) return;
  const el = inputFrom(e.target) ?? inputFrom(document.activeElement);
  if (!el) {
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('[contenteditable="true"], textarea')) log(`paste in an editor Maskr doesn't know: <${t.tagName.toLowerCase()} id="${t.id}" class="${t.className}">`);
    return;
  }
  const text = e.clipboardData?.getData('text/plain') ?? '';
  if (!text.trim()) return;
  if (lastMasked && norm(text) === norm(lastMasked)) {
    // The user is pasting Maskr's masked text themselves (a real paste the site always takes): lift the lock.
    setTimeout(() => {
      if (norm(readText(el)) === norm(lastMasked)) { suspect = false; log('box holds the masked text from a real paste: sends unlocked'); done(); }
      else log('box has more than the masked text: select all before pasting');
    }, 400);
    return;
  }
  log('paste detected');
  reviewing = true; // block sends from this moment, before the check finishes
  chip(t('composer.analyzing'));
  setTimeout(() => reviewPaste(el), 300); // after the site has inserted it
}, true);

async function reviewPaste(el: HTMLElement) {
  await check(el, readText(el), done);
}

// ---------- UI (shadow DOM, design tokens) ----------
const root = document.createElement('maskr-root');
// Closed so the site's scripts can't read real values in the panel; the e2e build opens it for Playwright.
const shadow = root.attachShadow({ mode: import.meta.env.VITE_E2E ? 'open' : 'closed' });
shadow.innerHTML = `<style>${tokensCss}
:host { all: initial; }
* { box-sizing: border-box; font: 13px/1.45 var(--font); color: var(--text); }
.chip, .panel { position: fixed; inset-inline-end: 20px; z-index: 2147483647; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-shadow: var(--shadow); }
.chip { inset-block-end: 96px; padding: 6px 14px; border-radius: var(--r-pill); cursor: pointer; color: var(--primary-text); font-weight: 500; }
/* Top-anchored so no panel button lands where the chip was clicked. */
.panel { inset-block-start: 72px; inline-size: 400px; max-block-size: 78vh; overflow: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; } .spacer { flex: 1; }
.badge { font-size: 11px; font-weight: 500; padding: 1px 8px; border-radius: var(--r-pill); border: 1px solid var(--border); background: var(--surface-2); }
.badge.device, .device { color: var(--device-text); } .badge.cloud, .cloud { color: var(--cloud-text); }
.badge.warn { color: var(--warning-text); }
.warn { color: var(--warning-text); background: color-mix(in srgb, var(--warning) 12%, transparent); border: 1px solid color-mix(in srgb, var(--warning) 50%, transparent); border-radius: var(--r-card); padding: 8px; }
.item { display: grid; grid-template-columns: auto auto 1fr auto; gap: 6px; align-items: center; border-block-end: 1px solid var(--border); padding-block: 4px; }
.token { color: var(--primary-text); background: var(--chip); border-radius: 6px; padding-inline: 4px; font-family: var(--mono); font-size: 11px; }
.muted { color: var(--muted); } .dim { color: var(--muted); font-size: 11px; }
mark { background: var(--chip); color: var(--primary-text); border-radius: 4px; padding-inline: 2px; }
.preview { white-space: pre-wrap; background: var(--surface-2); border-radius: var(--r-card); padding: 8px; max-block-size: 160px; overflow: auto; }
button { cursor: pointer; border-radius: var(--r-ctl); border: 1px solid var(--border); background: var(--surface); padding: 6px 12px; font-weight: 500; min-block-size: 28px; }
button:hover:not(:disabled) { background: var(--hover); }
button.primary { background: var(--primary); border-color: var(--primary); color: #fff; } button:disabled { opacity: .45; cursor: not-allowed; }
input, select { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-ctl); padding: 4px 8px; }
:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.answer { white-space: pre-wrap; }
</style><div id="ui"></div>`;
const ui = shadow.getElementById('ui')!;
document.documentElement.append(root);

const h = (tag: string, props: Record<string, any> = {}, ...kids: (Node | string | null)[]) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k): k is Node | string => k !== null));
  return el;
};

/** Last masked prompt Maskr sent from this tab, for "Open in workspace" after sending. */
let lastSent = '';
let lastRisk = 0;

/** Hands the masked prompt, the latest reply (masked again) and this tab's vault to the workspace. */
function openInWorkspace(masked: string, v: Vault, sent: boolean, risk: number) {
  const tokens = Object.entries(v).map(([tok, value]) => ({ type: tok.slice(1).split('_')[0] as EntityType, value, source: 'manual' as const, enabled: true }));
  const last = sent && SITE.reply ? [...document.querySelectorAll<HTMLElement>(SITE.reply)].at(-1) : undefined;
  const data: Handoff = {
    masked, vault: v, site: HOST, risk, sent, profileId: activeProfile()?.id ?? null,
    reply: last?.innerText.trim() ? mask(last.innerText.trim(), tokens, v).masked : undefined,
  };
  send({ kind: 'handoff', data }).then(() => log('opened in workspace'), (e) => log('open in workspace failed', e));
}
const workspaceChip = (label: string) => chip(`${label} · Open in workspace`, () => openInWorkspace(lastSent, vault, true, lastRisk));

function chip(label: string, onClick?: () => void) {
  ui.replaceChildren(h('div', { className: 'chip', textContent: label, onclick: onClick ?? null, role: 'status' }));
}

/** The original text with the items that will be hidden highlighted. Shown only inside Maskr's closed shadow root. */
function highlighted(text: string, entities: Entity[]) {
  const m = mask(text, entities);
  return restoreParts(m.masked, m.vault).map((p) => (p.restored ? h('mark', { textContent: p.text }) : p.text));
}

/** `text` is the whole box as written. Nothing in it changes until "Send masked". */
let panelSeq = 0;
/** `pending`: Nano's result, still coming. Send masked stays off until it arrives (or times out). */
function openPanel(el: HTMLElement, text: string, first: Analysis, pending?: Promise<Analysis>) {
  reviewing = true;
  const seq = ++panelSeq;
  let analysis = first;
  let checking = !!pending;
  // `text` is the box as written (compared before sending); `body` is what gets masked, without a rules trigger.
  const body = parseTrigger(text).text;
  let sending = false;
  let entities: Entity[] = first.entities.map((e) => ({ ...e }));
  // Ignore clicks that arrive right after opening (e.g. the second half of a double-click on the chip).
  const openedAt = performance.now();
  const deliberate = (fn: () => void) => () => { if (performance.now() - openedAt > 400) fn(); };
  const profile = activeProfile();
  pending?.then((full) => {
    if (seq !== panelSeq) return; // panel closed or replaced meanwhile
    // Keep the user's ticks; add what Nano found that patterns didn't.
    entities = dedupe([...entities, ...full.entities.filter((n) => !entities.some((e) => e.value === n.value))]);
    analysis = { ...full, entities };
    checking = false;
    render();
  });

  const render = (answer?: Node) => {
    const decision = route({ ...analysis, entities });
    const level = riskLevel(analysis.risk, policy.risk_threshold);
    const { masked } = mask(body, entities, vault);
    const items = entities.map((e, i) => h('label', { className: 'item' },
      h('input', { type: 'checkbox', checked: e.enabled, onchange: () => { entities[i] = { ...e, enabled: !e.enabled }; render(); } }),
      h('span', { className: 'token', textContent: e.type }),
      h('span', { textContent: e.value }),
      h('span', { className: 'dim', textContent: t(`review.source.${e.source}`) }),
    ));
    const addInput = h('input', { placeholder: t('review.addPlaceholder'), ariaLabel: t('review.addPlaceholder') }) as HTMLInputElement;
    const addType = h('select', { ariaLabel: 'Type' }, ...ENTITY_TYPES.map((x) => h('option', { textContent: x }))) as HTMLSelectElement;
    const add = () => {
      const v = addInput.value.trim();
      if (v && body.includes(v)) { entities = [...entities.filter((x) => x.value !== v), { type: addType.value as EntityType, value: v, source: 'manual', enabled: true }]; render(); }
    };
    ui.replaceChildren(h('div', { className: 'panel', role: 'dialog', ariaLabel: t('review.title') },
      h('div', { className: 'row' },
        h('b', { textContent: t('review.items', { n: entities.filter((e) => e.enabled).length }) }),
        h('span', { className: `badge ${decision.route}`, textContent: decision.route === 'cloud' ? 'Cloud OK' : 'On-device only' }),
        h('span', { className: `badge ${level === 'high' ? 'cloud' : level === 'medium' ? 'warn' : 'device'}`, textContent: `${t(`risk.${level}`)} · ${analysis.risk}` }),
        h('span', { className: 'spacer' }),
        h('button', { textContent: '×', ariaLabel: 'Close', onclick: done }),
      ),
      rulesPicker(el, text, profile),
      policy.banner || profile?.banner ? h('div', { className: 'warn', textContent: policy.banner || profile!.banner! }) : null,
      checking ? h('div', { className: 'muted', role: 'status', textContent: 'Checking with Gemini Nano on this device… pattern matches shown so far.' })
        : analysis.detector === 'patterns' ? h('div', { className: 'warn', textContent: t('patternsOnly') }) : null,
      h('div', { className: 'muted', textContent: t(`route.reason.${decision.reason}`, { risk: analysis.risk, threshold: policy.risk_threshold }) }),
      h('div', {}, ...items),
      h('div', { className: 'row' }, addInput, addType, h('button', { textContent: t('review.add'), onclick: add })),
      h('div', { className: 'muted', textContent: t('review.youWrote') }),
      h('div', { className: 'preview original' }, ...highlighted(body, entities)),
      h('div', { className: 'muted', textContent: t('review.cloudSees') }),
      h('div', { className: 'preview', textContent: masked }),
      h('div', { className: 'row' },
        h('span', { className: 'spacer' }),
        h('button', { textContent: 'Open in workspace', title: 'Review and restore there; nothing is sent', onclick: deliberate(() => { const r = mask(body, entities, vault); openInWorkspace(r.masked, r.vault, false, analysis.risk); }) }),
        h('button', { textContent: t('review.keep'), className: decision.route === 'device' ? 'primary' : '', onclick: deliberate(keepLocal) }),
        h('button', { textContent: t('review.send'), className: decision.route === 'cloud' ? 'primary' : '', disabled: checking || decision.route === 'device', title: checking ? 'Gemini Nano is still checking' : decision.route === 'device' ? t(`route.reason.${decision.reason}`, { risk: analysis.risk, threshold: policy.risk_threshold }) : '', onclick: deliberate(sendOnce) }),
      ),
      answer ?? null,
    ));
  };

  async function sendMasked() {
    if (readText(el) !== text) {
      // The box changed after the check (typing, draft restore): check again rather than mask stale text.
      return review(el);
    }
    const res = mask(body, entities, vault);
    const left = leaks(res.masked, entities, policy.custom_terms);
    if (left.length) {
      // Something the review didn't list would leave: add it as an item and let the user decide.
      entities = dedupe([...entities, ...left.map((e) => ({ ...e, enabled: true }))]);
      return render(h('div', { className: 'warn', textContent: `${left.length} more item(s) found. Review them, then send again.` }));
    }
    vault = res.vault;
    const before = userBubbles().length;
    const result = SITE.send ? await guardedSubmit(editorFor(el), res.masked, entities, policy.custom_terms, settle) : 'mismatch';
    log(`send masked: ${result}`);
    if (result === 'sent') {
      send({ kind: 'stats', delta: statsDelta(entities, 'cloud') }).catch(log);
      reviewing = false;
      lastSent = res.masked; lastRisk = analysis.risk;
      workspaceChip(`↑ ${t('badge.cloud')} · ${t('review.items', { n: entities.filter((e) => e.enabled).length })}`);
      confirmSent(before, entities);
      return;
    }
    // The site didn't take Maskr's edit, or Gmail (never auto-send). Nothing was sent. Hand over by a real paste.
    lastMasked = res.masked;
    suspect = true;
    navigator.clipboard.writeText(res.masked).catch((e) => log('clipboard write failed', e));
    render(showUnsafe(false));
  }

  const sendOnce = async () => {
    if (sending) return;
    sending = true;
    await sendMasked().finally(() => (sending = false));
  };

  async function keepLocal() {
    render(h('div', { className: 'muted', textContent: '…' }));
    const res = await send<AnswerRes>({ kind: 'answerLocal', text: body });
    if ('error' in res) return render(h('div', { className: 'warn', textContent: t('error.nanoUnavailable') }));
    send({ kind: 'stats', delta: statsDelta(entities, 'device') }).catch(log);
    render(h('div', {}, h('span', { className: 'badge device', textContent: `● ${t('badge.device')}` }), h('div', { className: 'answer', textContent: res.text })));
  }

  render();
}

/** Rules picker in the panel. Changing it checks the box again with the new rules; it never sends. */
function rulesPicker(el: HTMLElement, text: string, current: ReturnType<typeof activeProfile>) {
  const sel = h('select', { ariaLabel: 'Rules' },
    h('option', { value: '', textContent: 'Team rules only' }),
    ...PRESET_PROFILES.map((p) => h('option', { value: p.id, textContent: `${p.name} (${p.trigger})`, selected: p.id === current?.id })),
  ) as HTMLSelectElement;
  const remember = h('input', { type: 'checkbox' }) as HTMLInputElement;
  sel.onchange = async () => {
    tabProfile = sel.value || null;
    if (remember.checked) {
      const { siteProfiles = {} } = await chrome.storage.sync.get('siteProfiles');
      await chrome.storage.sync.set({ siteProfiles: { ...(siteProfiles as object), [HOST]: sel.value } });
    }
    applyRules();
    const body = parseTrigger(text).text;
    openPanel(el, text, localAnalysis(body), analyze(body));
  };
  return h('div', { className: 'row' }, h('span', { className: 'muted', textContent: 'Rules' }), sel,
    h('label', { className: 'muted' }, remember, 'Remember for this site'));
}

function showUnsafe(asChip = true): Node {
  const msg = h('div', { className: 'warn' },
    h('b', { textContent: "Couldn't mask safely, nothing was sent." }),
    h('div', { textContent: 'The masked text is on your clipboard. Click in the message box, press ⌘A (Ctrl+A), then ⌘V (Ctrl+V), then send.' }),
  );
  if (asChip) ui.replaceChildren(h('div', { className: 'panel', role: 'alert' }, msg, h('button', { textContent: 'Copy masked text again', onclick: () => navigator.clipboard.writeText(lastMasked) })));
  return msg;
}

// ---------- after sending: check what the site actually received ----------
const userBubbles = () => (SITE.userMsg ? document.querySelectorAll<HTMLElement>(SITE.userMsg) : ([] as unknown as NodeListOf<HTMLElement>));

/** Watches for the new user message and raises the alarm if any real value is in it. */
async function confirmSent(before: number, entities: Entity[]) {
  if (!SITE.userMsg) return;
  for (let i = 0; i < 40 && userBubbles().length <= before; i++) await new Promise((r) => setTimeout(r, 250));
  const bubble = [...userBubbles()].at(-1);
  if (!bubble || userBubbles().length <= before) return log('send not confirmed: no new user message appeared');
  const leaked = entities.filter((e) => e.enabled && bubble.innerText.includes(e.value));
  if (!leaked.length) return log('send confirmed: the site received masked text only');
  log(`LEAK: the site received ${leaked.length} unmasked item(s) [${leaked.map((e) => e.type)}]`);
  suspect = true;
  ui.replaceChildren(h('div', { className: 'panel', role: 'alert' },
    h('b', { className: 'cloud', textContent: `⚠ ${leaked.length} private item(s) reached the site unmasked` }),
    h('div', { className: 'muted', textContent: 'Maskr wrote the masked text, but the site sent the original. Delete this chat, and turn Maskr off for this site until it is fixed.' }),
    h('button', { textContent: '×', ariaLabel: 'Close', onclick: done }),
  ));
}

// ---------- restore replies in place ----------
// Text nodes are updated in place (no new elements), so the site's own framework keeps working;
// the teal highlight uses the CSS Custom Highlight API instead of wrapping spans.
const restoredRanges = new Map<Text, [number, number][]>();
const style = document.createElement('style');
style.textContent = '::highlight(maskr-restored) { background-color: rgb(92 200 184 / .25); color: #5cc8b8; }';
document.head.append(style);

function restoreNode(node: Text): number {
  const value = node.nodeValue ?? '';
  if (!TOKEN_RE.test(value)) return 0;
  TOKEN_RE.lastIndex = 0;
  let out = '';
  let last = 0;
  const ranges: [number, number][] = [];
  for (const m of value.matchAll(TOKEN_RE)) {
    const real = vault[m[0]];
    if (real === undefined) continue;
    out += value.slice(last, m.index);
    ranges.push([out.length, out.length + real.length]);
    out += real;
    last = m.index! + m[0].length;
  }
  if (!ranges.length) return 0;
  node.nodeValue = out + value.slice(last);
  restoredRanges.set(node, [...(restoredRanges.get(node) ?? []), ...ranges]);
  return ranges.length;
}

let timer = 0;
function restoreAll() {
  if (!Object.keys(vault).length) return;
  let n = 0;
  for (const reply of document.querySelectorAll(SITE.reply)) {
    const walker = document.createTreeWalker(reply, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) n += restoreNode(walker.currentNode as Text);
  }
  const hl = new Highlight();
  for (const [node, ranges] of restoredRanges) {
    if (!node.isConnected) { restoredRanges.delete(node); continue; }
    for (const [s, e] of ranges) {
      if (e > (node.nodeValue?.length ?? 0)) continue;
      const r = new Range(); r.setStart(node, s); r.setEnd(node, e); hl.add(r);
    }
  }
  CSS.highlights.set('maskr-restored', hl);
  if (n) lastSent ? workspaceChip(`● ${t('restored', { n: hl.size })}`) : chip(`● ${t('restored', { n: hl.size })}`);
}
new MutationObserver(() => { clearTimeout(timer); timer = window.setTimeout(restoreAll, 250); })
  .observe(document.body, { subtree: true, childList: true, characterData: true });

declare const __MASKR_BUILD__: string;
refresh().then(() => log(`content script ready, build ${__MASKR_BUILD__}, on ${HOST}, protection ${enabled ? 'on' : 'off'}`));
