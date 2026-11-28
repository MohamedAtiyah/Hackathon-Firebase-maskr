import {
  decideRoute, dedupe, DEFAULT_POLICY, detectNames, dropCovered, detectPatterns, ENTITY_TYPES, heuristicRisk, leaks, mask, restoreParts, riskLevel, statsDelta, t, TOKEN_RE,
  type Analysis, type Entity, type EntityType, type Policy, type Vault,
} from '@maskr/core';
import { getSettings, siteOn, type AnswerRes, type Req, type StatusRes } from './msg';
import { SITES } from './sites';
import { guardedSubmit, type Editor } from './submit';

const HOST = location.hostname.replace(/^www\./, '');
const SITE = SITES[HOST];
/** token -> real value for this tab. Memory only: gone when the tab closes. */
let vault: Vault = {};
let policy: Policy = DEFAULT_POLICY;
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
/** Set while the box holds Maskr's masked paste: the site's own Enter / send button runs this checked send. */
let pendingSend: (() => void) | null = null;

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
  if (st && !('error' in st)) policy = st.policy;
}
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

async function analyze(text: string): Promise<Analysis> {
  const res = await send<Analysis | { error: string }>({ kind: 'analyze', text }).catch((e) => ({ error: String(e) }));
  if (!('error' in res)) {
    log(`analyze: ${res.detector}, ${res.entities.length} items [${res.entities.map((e) => e.type)}], risk ${res.risk}`);
    return res;
  }
  // Extension pages unreachable: still mask with patterns, never send raw.
  log('analyze fell back to local patterns:', res.error);
  const entities = dropCovered(dedupe([...detectPatterns(text, policy.custom_terms), ...detectNames(text)]), text);
  return { entities, risk: heuristicRisk(entities), reason: '', detector: 'patterns' };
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
    log(`send blocked (${e.type}): review in progress`);
    return pendingSend?.();
  }
  log(`submit intercepted (${e.type})`);
  await review(el);
}

/** Checks the editor's current text and opens the panel, or sends it as-is when it is provably clean. */
async function review(el: HTMLElement) {
  reviewing = true;
  chip(t('composer.analyzing'));
  const text = readText(el);
  const analysis = await analyze(text);
  // Placeholders Maskr already put there aren't new private items.
  analysis.entities = analysis.entities.filter((e) => !TOKEN_ONLY.test(e.value));
  if (!analysis.entities.length && decideRoute(analysis.risk, policy.risk_threshold).route === 'cloud') {
    const result = SITE.send ? await guardedSubmit(editorFor(el), text, [], policy.custom_terms, settle) : 'mismatch';
    log(`clean prompt: ${result}`);
    if (result === 'sent') return done();
  }
  openPanel(el, text, analysis, 'box');
}

const TOKEN_ONLY = /^\[[A-Z]+_\d+\]$/;

function done() {
  reviewing = false;
  pendingSend = null;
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

// Window + capture: runs before the editor's own paste handler, so a pasted prompt never lands in the page raw.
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
    // The user is pasting Maskr's masked text themselves: let the site take it natively, then lift the lock.
    log('masked paste allowed through');
    setTimeout(() => {
      if (norm(readText(el)) === norm(lastMasked)) { suspect = false; log('box holds the masked text from a real paste: sends unlocked'); done(); }
      else log('box has more than the masked text: select all before pasting');
    }, 400);
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
  log('paste held: masking before it reaches the box');
  reviewPaste(el, text);
}, true);

async function reviewPaste(el: HTMLElement, text: string) {
  reviewing = true;
  chip(t('composer.analyzing'));
  const a = await analyze(text);
  if (!a.entities.length && decideRoute(a.risk, policy.risk_threshold).route === 'cloud') {
    log('paste is clean, inserting it');
    done();
    el.focus();
    return insertAtSelection(el, text);
  }
  const draft = readText(el);
  // Too risky for the cloud even when masked: put nothing in the box.
  if (decideRoute(a.risk, policy.risk_threshold).route === 'device') return openPanel(el, text, a, { draft });
  const res = mask(text, a.entities, vault);
  vault = res.vault;
  el.focus();
  insertAtSelection(el, res.masked);
  await settle();
  const shown = readText(el);
  const inserted = norm(shown).includes(norm(res.masked));
  log(inserted ? 'masked paste placed in the box' : 'could not place the masked paste in the box');
  openPanel(el, text, a, inserted ? { draft, shown, masked: res.masked } : { draft });
}

// ---------- UI (shadow DOM, design tokens) ----------
const root = document.createElement('maskr-root');
// Closed so the site's scripts can't read real values in the panel; the e2e build opens it for Playwright.
const shadow = root.attachShadow({ mode: import.meta.env.VITE_E2E ? 'open' : 'closed' });
shadow.innerHTML = `<style>
:host { all: initial; }
* { box-sizing: border-box; font: 13px/1.45 Inter, system-ui, sans-serif; color: #f4f2ff; }
.chip, .panel { position: fixed; inset-inline-end: 20px; z-index: 2147483647; background: #1f1b3d; border: 1px solid #36306a; border-radius: 16px; box-shadow: 0 8px 32px rgb(0 0 0 / .4); }
.chip { inset-block-end: 96px; padding: 6px 12px; border-radius: 999px; cursor: pointer; color: #a9a1f5; }
/* Top-anchored so no panel button lands where the chip was clicked. */
.panel { inset-block-start: 72px; inline-size: 380px; max-block-size: 75vh; overflow: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; } .spacer { flex: 1; }
.badge { font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 999px; border: 1px solid; }
.device { color: #5cc8b8; } .cloud { color: #e8907a; } .warn { color: #f2c26b; border: 1px solid #f2c26b; border-radius: 10px; padding: 8px; }
.item { display: grid; grid-template-columns: auto auto 1fr auto; gap: 6px; align-items: center; border-block-end: 1px solid #36306a; padding-block: 4px; }
.token { color: #a9a1f5; background: #3a3175; border-radius: 6px; padding-inline: 4px; font-family: ui-monospace, monospace; }
.muted { color: #a9a5c9; } .dim { color: #6f6a99; font-size: 11px; }
mark { background: #3a3175; color: #a9a1f5; border-radius: 4px; padding-inline: 2px; }
.preview { white-space: pre-wrap; background: #14122c; border: 1px dashed #36306a; border-radius: 12px; padding: 8px; max-block-size: 160px; overflow: auto; }
button { cursor: pointer; border-radius: 10px; border: 1px solid #36306a; background: #2a2550; padding: 6px 12px; }
button.primary { background: #7c6cf0; border-color: #7c6cf0; } button:disabled { opacity: .45; cursor: not-allowed; }
input, select { background: #14122c; border: 1px solid #36306a; border-radius: 8px; padding: 4px 6px; }
.answer { white-space: pre-wrap; }
</style><div id="ui"></div>`;
const ui = shadow.getElementById('ui')!;
document.documentElement.append(root);

const h = (tag: string, props: Record<string, any> = {}, ...kids: (Node | string | null)[]) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k): k is Node | string => k !== null));
  return el;
};

function chip(label: string, onClick?: () => void) {
  ui.replaceChildren(h('div', { className: 'chip', textContent: label, onclick: onClick ?? null, role: 'status' }));
}

/** The original text with the items that will be hidden highlighted. Shown only inside Maskr's closed shadow root. */
function highlighted(text: string, entities: Entity[]) {
  const m = mask(text, entities);
  return restoreParts(m.masked, m.vault).map((p) => (p.restored ? h('mark', { textContent: p.text }) : p.text));
}

/**
 * `'box'`: `text` is the whole box; Send masked replaces it.
 * Otherwise `text` is a held paste and `draft` is what the box held before it. `shown`/`masked` are set when the masked
 * paste is already in the box.
 */
function openPanel(el: HTMLElement, text: string, analysis: Analysis, from: 'box' | { draft: string; shown?: string; masked?: string }) {
  reviewing = true;
  pendingSend = null;
  let sending = false;
  const inBox = from !== 'box' && from.shown !== undefined;
  let entities: Entity[] = analysis.entities.map((e) => ({ ...e }));
  // Ignore clicks that arrive right after opening (e.g. the second half of a double-click on the chip).
  const openedAt = performance.now();
  const deliberate = (fn: () => void) => () => { if (performance.now() - openedAt > 400) fn(); };
  const decision = decideRoute(analysis.risk, policy.risk_threshold);
  const level = riskLevel(analysis.risk, policy.risk_threshold);

  const render = (answer?: Node) => {
    const { masked } = mask(text, entities, vault);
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
      if (v && text.includes(v)) { entities = [...entities.filter((x) => x.value !== v), { type: addType.value as EntityType, value: v, source: 'manual', enabled: true }]; render(); }
    };
    ui.replaceChildren(h('div', { className: 'panel', role: 'dialog', ariaLabel: t('review.title') },
      h('div', { className: 'row' },
        h('b', { textContent: t('review.items', { n: entities.filter((e) => e.enabled).length }) }),
        h('span', { className: `badge ${level === 'high' ? 'cloud' : level === 'medium' ? 'warn' : 'device'}`, textContent: `${t(`risk.${level}`)} · ${analysis.risk}` }),
        h('span', { className: 'spacer' }),
        h('button', { textContent: '×', ariaLabel: 'Close', onclick: done }),
      ),
      analysis.detector === 'patterns' ? h('div', { className: 'warn', textContent: t('patternsOnly') }) : null,
      inBox ? h('div', { textContent: t('review.inserted', { site: SITE.label }) }) : null,
      h('div', { className: 'muted', textContent: t(`route.reason.${decision.reason}`, { risk: analysis.risk, threshold: policy.risk_threshold }) }),
      h('div', {}, ...items),
      h('div', { className: 'row' }, addInput, addType, h('button', { textContent: t('review.add'), onclick: add })),
      h('div', { className: 'muted', textContent: t('review.youWrote') }),
      h('div', { className: 'preview original' }, ...highlighted(text, entities)),
      h('div', { className: 'muted', textContent: t('review.cloudSees') }),
      h('div', { className: 'preview', textContent: masked }),
      h('div', { className: 'row' },
        h('span', { className: 'spacer' }),
        h('button', { textContent: t('review.keep'), className: decision.route === 'device' ? 'primary' : '', onclick: deliberate(keepLocal) }),
        h('button', { textContent: t('review.send'), className: decision.route === 'cloud' ? 'primary' : '', disabled: decision.route === 'device', title: decision.route === 'device' ? t('route.reason.above_threshold', { risk: analysis.risk, threshold: policy.risk_threshold }) : '', onclick: deliberate(sendOnce) }),
      ),
      answer ?? null,
    ));
  };

  async function sendMasked() {
    const expected = from === 'box' ? text : from.shown;
    if (expected !== undefined && readText(el) !== expected) {
      // The box changed after the check (typing, draft restore): check again rather than mask stale text.
      return review(el);
    }
    const res = mask(text, entities, vault);
    const left = leaks(res.masked, entities, policy.custom_terms);
    if (left.length) {
      // Something the review didn't list would leave: add it as an item and let the user decide.
      entities = dedupe([...entities, ...left.map((e) => ({ ...e, enabled: true }))]);
      return render(h('div', { className: 'warn', textContent: `${left.length} more item(s) found. Review them, then send again.` }));
    }
    vault = res.vault;
    // A held paste keeps the draft already in the box. If the items are unchanged, the box is already right.
    const target =
      from === 'box' ? res.masked
      : from.shown !== undefined && res.masked === from.masked ? from.shown
      : [from.draft, res.masked].filter(Boolean).join('\n');
    if (leaks(target, entities, policy.custom_terms).length) {
      log('box has other unmasked content, reviewing the whole box');
      return review(el);
    }
    const before = userBubbles().length;
    const result = SITE.send ? await guardedSubmit(editorFor(el), target, entities, policy.custom_terms, settle) : 'mismatch';
    log(`send masked: ${result}`);
    if (result === 'sent') {
      send({ kind: 'stats', delta: statsDelta(entities, 'cloud') }).catch(log);
      reviewing = false;
      pendingSend = null;
      chip(`↑ ${t('badge.cloud')} · ${t('review.items', { n: entities.filter((e) => e.enabled).length })}`);
      confirmSent(before, entities);
      return;
    }
    // The site didn't take Maskr's edit, or Gmail (never auto-send). Nothing was sent. Hand over by a real paste.
    lastMasked = target;
    suspect = true;
    navigator.clipboard.writeText(target).catch((e) => log('clipboard write failed', e));
    render(showUnsafe(false));
  }

  const sendOnce = async () => {
    if (sending) return;
    sending = true;
    await sendMasked().finally(() => (sending = false));
  };
  if (inBox && decision.route === 'cloud') pendingSend = sendOnce;

  async function keepLocal() {
    render(h('div', { className: 'muted', textContent: '…' }));
    const res = await send<AnswerRes>({ kind: 'answerLocal', text });
    if ('error' in res) return render(h('div', { className: 'warn', textContent: t('error.nanoUnavailable') }));
    send({ kind: 'stats', delta: statsDelta(entities, 'device') }).catch(log);
    render(h('div', {}, h('span', { className: 'badge device', textContent: `● ${t('badge.device')}` }), h('div', { className: 'answer', textContent: res.text })));
  }

  render();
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
  if (n) chip(`● ${t('restored', { n: hl.size })}`);
}
new MutationObserver(() => { clearTimeout(timer); timer = window.setTimeout(restoreAll, 250); })
  .observe(document.body, { subtree: true, childList: true, characterData: true });

declare const __MASKR_BUILD__: string;
refresh().then(() => log(`content script ready, build ${__MASKR_BUILD__}, on ${HOST}, protection ${enabled ? 'on' : 'off'}`));
