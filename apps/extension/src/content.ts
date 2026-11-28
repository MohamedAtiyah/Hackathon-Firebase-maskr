import {
  decideRoute, dedupe, DEFAULT_POLICY, detectNames, detectPatterns, ENTITY_TYPES, heuristicRisk, leaks, mask, riskLevel, statsDelta, t, TOKEN_RE,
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
const readText = (el: HTMLElement) => (el instanceof HTMLTextAreaElement ? el.value : el.innerText).trim();

function editorFor(el: HTMLElement): Editor {
  return {
    read: () => readText(el),
    write(text) {
      el.focus();
      if (el instanceof HTMLTextAreaElement) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      document.execCommand('insertText', false, text);
    },
    submit() {
      const btn = [...document.querySelectorAll<HTMLButtonElement>(SITE.send!)].find(visible);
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

// ProseMirror reads DOM changes back into its state asynchronously; give it two frames plus a beat.
const settle = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))));

async function analyze(text: string): Promise<Analysis> {
  const res = await send<Analysis | { error: string }>({ kind: 'analyze', text }).catch((e) => ({ error: String(e) }));
  if (!('error' in res)) {
    log(`analyze: ${res.detector}, ${res.entities.length} items [${res.entities.map((e) => e.type)}], risk ${res.risk}`);
    return res;
  }
  // Extension pages unreachable: still mask with patterns, never send raw.
  log('analyze fell back to local patterns:', res.error);
  const entities = dedupe([...detectPatterns(text, policy.custom_terms), ...detectNames(text)]);
  return { entities, risk: heuristicRisk(entities), reason: '', detector: 'patterns' };
}

async function intercept(e: Event, el: HTMLElement) {
  if (bypass || !enabled) return;
  const text = readText(el);
  if (!text) return;
  // Block first, decide later: nothing typed into the box leaves without passing the guard.
  e.preventDefault();
  e.stopImmediatePropagation();
  if (reviewing) return log(`send blocked (${e.type}): review in progress`);
  log(`submit intercepted (${e.type})`);
  await review(el);
}

/** Checks the editor's current text and opens the panel, or sends it as-is when it is provably clean. */
async function review(el: HTMLElement) {
  reviewing = true;
  chip(t('composer.analyzing'));
  const text = readText(el);
  const analysis = await analyze(text);
  if (!analysis.entities.length && decideRoute(analysis.risk, policy.risk_threshold).route === 'cloud') {
    const result = SITE.send ? await guardedSubmit(editorFor(el), text, [], policy.custom_terms, settle) : 'mismatch';
    log(`clean prompt: ${result}`);
    if (result === 'sent') return done();
  }
  openPanel(el, text, analysis);
}

function done() {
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

document.addEventListener('paste', (e) => {
  const el = inputFrom(e.target);
  if (!el || !enabled) return;
  log('paste detected');
  chip(t('composer.analyzing'));
  setTimeout(async () => {
    const a = await analyze(readText(el));
    if (reviewing) return; // a send started meanwhile and owns the UI
    // Chip only opens the panel, never sends. The panel re-reads the box, since it may have changed since the paste.
    if (a.entities.length) chip(t('review.items', { n: a.entities.length }), () => { reviewing = true; review(el); });
    else ui.replaceChildren();
  }, 50);
}, true);

// ---------- UI (shadow DOM, design tokens) ----------
const root = document.createElement('maskr-root');
const shadow = root.attachShadow({ mode: 'closed' });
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

function openPanel(el: HTMLElement, text: string, analysis: Analysis) {
  reviewing = true;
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
      h('div', { className: 'muted', textContent: t(`route.reason.${decision.reason}`, { risk: analysis.risk, threshold: policy.risk_threshold }) }),
      h('div', {}, ...items),
      h('div', { className: 'row' }, addInput, addType, h('button', { textContent: t('review.add'), onclick: add })),
      h('div', { className: 'muted', textContent: t('review.cloudSees') }),
      h('div', { className: 'preview', textContent: masked }),
      h('div', { className: 'row' },
        h('span', { className: 'spacer' }),
        h('button', { textContent: t('review.keep'), className: decision.route === 'device' ? 'primary' : '', onclick: deliberate(keepLocal) }),
        h('button', { textContent: t('review.send'), className: decision.route === 'cloud' ? 'primary' : '', disabled: decision.route === 'device', title: decision.route === 'device' ? t('route.reason.above_threshold', { risk: analysis.risk, threshold: policy.risk_threshold }) : '', onclick: deliberate(sendMasked) }),
      ),
      answer ?? null,
    ));
  };

  async function sendMasked() {
    if (readText(el) !== text) {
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
    const result = SITE.send ? await guardedSubmit(editorFor(el), res.masked, entities, policy.custom_terms, settle) : 'mismatch';
    log(`send masked: ${result}`);
    if (result === 'sent') {
      send({ kind: 'stats', delta: statsDelta(entities, 'cloud') }).catch(log);
      reviewing = false;
      chip(`↑ ${t('badge.cloud')} · ${t('review.items', { n: entities.filter((e) => e.enabled).length })}`);
      return;
    }
    // The box wouldn't take the masked text, or Gmail (never auto-send): nothing was sent. Hand it over by clipboard.
    navigator.clipboard.writeText(res.masked).catch(() => {});
    render(h('div', { className: 'warn', textContent: 'Nothing was sent. The masked text is on your clipboard: replace the text in the box with it, then send.' }));
  }

  async function keepLocal() {
    render(h('div', { className: 'muted', textContent: '…' }));
    const res = await send<AnswerRes>({ kind: 'answerLocal', text });
    if ('error' in res) return render(h('div', { className: 'warn', textContent: t('error.nanoUnavailable') }));
    send({ kind: 'stats', delta: statsDelta(entities, 'device') }).catch(log);
    render(h('div', {}, h('span', { className: 'badge device', textContent: `● ${t('badge.device')}` }), h('div', { className: 'answer', textContent: res.text })));
  }

  render();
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

refresh().then(() => log(`content script ready on ${HOST}, protection ${enabled ? 'on' : 'off'}`));
