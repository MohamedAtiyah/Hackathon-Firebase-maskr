import { describe, expect, it } from 'vitest';
import { detectNames, detectPatterns, mask, type Entity } from '@maskr/core';
import { guardedSubmit, type Editor } from '../src/submit';

// Invariant #1: no submit path sends unmasked text.

const HR = 'Draft a formal warning for Jordan Ellis (ID EMP-48213, salary $72,400). He missed 6 shifts while recovering from knee surgery. His manager Priya Shah wants it fair but firm.';
const RAW = ['Jordan Ellis', 'EMP-48213', '$72,400', 'knee surgery', 'Priya Shah'];
const item = (type: Entity['type'], value: string): Entity => ({ type, value, source: 'nano', enabled: true });
// What Nano returned in the bug report: it missed Priya Shah.
const NANO_ITEMS = [item('PERSON', 'Jordan Ellis'), item('ID', 'EMP-48213'), item('MONEY', '$72,400'), item('HEALTH', 'knee surgery')];
const settle = () => Promise.resolve();

/** Models ProseMirror: DOM changes at once, the state that gets *sent* only catches up on settle (or never). */
function fakeEditor(initial: string, behaviour: 'commits' | 'rejects' | 'never-settled' = 'commits') {
  let dom = initial;
  let state = initial;
  const sent: string[] = [];
  const editor: Editor = {
    read: () => (behaviour === 'never-settled' ? state : dom),
    write: (t) => { dom = t; },
    submit: () => sent.push(state),
  };
  const settleFn = async () => {
    if (behaviour === 'commits') state = dom;
    if (behaviour === 'rejects') dom = state; // editor re-renders its own state over our change
  };
  return { editor, sent, settle: settleFn };
}

const expectClean = (sent: string[]) => { for (const s of sent) for (const v of RAW) expect(s).not.toContain(v); };

describe('guardedSubmit (invariant #1)', () => {
  it('Send masked: the editor commits the masked text before submit', async () => {
    const { editor, sent, settle } = fakeEditor(HR);
    const all = [...NANO_ITEMS, ...detectNames(HR).filter((n) => !NANO_ITEMS.some((x) => x.value === n.value))];
    const { masked } = mask(HR, all);
    expect(await guardedSubmit(editor, masked, all, [], settle)).toBe('sent');
    expect(sent).toEqual([masked]);
    expectClean(sent);
  });

  it('regression: submitting before the editor settled would have sent the original', async () => {
    const { editor, sent } = fakeEditor(HR);
    editor.write(mask(HR, NANO_ITEMS).masked);
    editor.submit(); // the old code path: write + immediate click
    expect(sent[0]).toBe(HR);
  });

  it('editor rejects the write: never submits', async () => {
    const { editor, sent, settle } = fakeEditor(HR, 'rejects');
    expect(await guardedSubmit(editor, mask(HR, NANO_ITEMS).masked, NANO_ITEMS, [], settle)).toBe('mismatch');
    expect(sent).toEqual([]);
  });

  it('Nano missed a name: the name check still blocks the send', async () => {
    const { editor, sent, settle } = fakeEditor(HR);
    expect(await guardedSubmit(editor, mask(HR, NANO_ITEMS).masked, NANO_ITEMS, [], settle)).toBe('leak');
    expect(sent).toEqual([]);
  });

  it('pass-through (no items found) still refuses text with pattern hits', async () => {
    const { editor, sent, settle } = fakeEditor(HR);
    expect(await guardedSubmit(editor, HR, [], [], settle)).toBe('leak');
    expect(sent).toEqual([]);
  });

  it('pass-through of a clean prompt is sent unchanged', async () => {
    const clean = 'Explain how photosynthesis works in two sentences.';
    expect(detectPatterns(clean)).toEqual([]);
    const { editor, sent, settle } = fakeEditor(clean);
    expect(await guardedSubmit(editor, clean, [], [], settle)).toBe('sent');
    expect(sent).toEqual([clean]);
  });

  it('draft restore doubled the prompt: every copy is masked with the same tokens', async () => {
    const doubled = `${HR}\n${HR}`;
    const all = [...NANO_ITEMS, item('PERSON', 'Priya Shah')];
    const { masked } = mask(doubled, all);
    const { editor, sent, settle } = fakeEditor(doubled);
    expect(await guardedSubmit(editor, masked, all, [], settle)).toBe('sent');
    expect(sent[0].match(/\[PERSON_2\]/g)).toHaveLength(2);
    expectClean(sent);
  });
});
