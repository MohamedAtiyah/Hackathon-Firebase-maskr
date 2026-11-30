// A ChatGPT-shaped page with a real ProseMirror editor. Send transmits ProseMirror's *state*, like ChatGPT,
// not the DOM, so a DOM-only edit that ProseMirror didn't take in shows up as a leak.
import { baseKeymap } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { DOMParser as PMParser } from 'prosemirror-model';
import { schema } from 'prosemirror-schema-basic';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';

const w = window as any;
w.sent = [] as string[];
// ?stale=1 reproduces chatgpt.com: the site's own copy of the prompt only updates from real (trusted) keystrokes
// and pastes, so a programmatic edit changes what you see but not what gets sent.
const STALE = new URLSearchParams(location.search).has('stale');
let siteState = '';
const sendBtn = () => document.getElementById('send') as HTMLButtonElement;
const syncButton = () => { sendBtn().disabled = siteText() === ''; };
const siteText = () => (STALE ? siteState : stateText(view.state));
const mount = document.getElementById('composer')!;
const stateText = (s: EditorState) => s.doc.textBetween(0, s.doc.content.size, '\n').trim();

function send(view: EditorView) {
  const text = siteText();
  if (!text) return true;
  w.sent.push(text);
  const bubble = document.createElement('div');
  bubble.dataset.messageAuthorRole = 'user';
  bubble.textContent = text;
  const reply = document.createElement('div');
  reply.dataset.messageAuthorRole = 'assistant';
  // Echo every token back, like a model that kept the placeholders.
  reply.textContent = `Dear ${(text.match(/\[[A-Z]+_\d+\]/g) ?? ['(no tokens)']).join(', ')}, noted.`;
  document.getElementById('thread')!.append(bubble, reply);
  view.dispatch(view.state.tr.delete(0, view.state.doc.content.size));
  siteState = '';
  syncButton();
  return true;
}

const view = new EditorView(mount, {
  state: EditorState.create({ schema, plugins: [keymap({ Enter: (_s, _d, v) => send(v!) }), keymap(baseKeymap)] }),
  attributes: { id: 'prompt-textarea' },
  dispatchTransaction(tr) {
    view.updateState(view.state.apply(tr));
    syncButton();
  },
});
for (const type of ['keydown', 'paste']) {
  view.dom.addEventListener(type, (e) => {
    if (e.isTrusted) setTimeout(() => { siteState = stateText(view.state); syncButton(); }, 0);
  });
}
w.pmView = view;
w.pmText = () => stateText(view.state);
// ChatGPT restores old drafts into a fresh composer.
w.setDraft = (t: string) => {
  const el = document.createElement('div');
  el.textContent = t;
  view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, PMParser.fromSchema(schema).parse(el).content));
  siteState = stateText(view.state);
  syncButton();
};
w.siteText = siteText;
syncButton();
document.getElementById('send')!.addEventListener('click', () => send(view));
// ChatGPT focuses the composer when you type anywhere on the page.
document.addEventListener('keydown', (e) => {
  if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && document.activeElement !== view.dom) view.focus();
});
