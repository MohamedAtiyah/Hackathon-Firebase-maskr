import { describe, expect, it } from 'vitest';
import { detectNames, detectPatterns, mask, type Entity } from '@maskr/core';
import { guardedSubmit, type Editor } from '../src/submit';

// Invariant #1: no submit path sends unmasked text.

const HR = 'Draft a formal warning for Jordan Ellis (ID EMP-48213, salary $72,400). He missed 6 shifts while recovering from knee surgery. His manager Priya Shah wants it fair but firm.';
const RAW = ['Jordan Ellis', 'EMP-48213', '$72,400', 'knee surgery', 'Priya Shah'];
const item = (type: Entity['type'], value: string): Entity => ({ type, value, source: 'nano', enabled: true });
// What Nano returned in the bug report: it missed Priya Shah.
const NANO_ITEMS = [item('PERSON', 'Jordan Ellis'), item('ID', 'EMP-48213'), item('MONEY', '$72,400'), item('HEALTH', 'knee surgery')];
const ALL = [...NANO_ITEMS, item('PERSON', 'Priya Shah')];
const settle = () => Promise.resolve();

/**
 * Models a site editor. `commits`: our edits reach the state the site sends (plain ProseMirror).
 * `rejects`: the editor re-renders its own state over our edit. `chatgpt-stale`: our edit changes what you
 * see, but the state the site sends (and its send button) never follows: the bug seen on chatgpt.com.
 */
function fakeEditor(initial: string, behaviour: 'commits' | 'rejects' | 'chatgpt-stale' = 'commits') {
  let dom = initial;
  let state = initial;
  const sent: string[] = [];
  const editor: Editor = {
    read: () => dom,
    clear: () => { dom = ''; },
    write: (t) => { dom = t; },
    sendReady: () => state.trim() !== '',
    submit: () => sent.push(state),
  };
  const settleFn = async () => {
    if (behaviour === 'commits') state = dom;
    if (behaviour === 'rejects') dom = state;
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

  it('regression (chatgpt.com): the box shows masked text but the site state is stale: nothing is sent', async () => {
    const { editor, sent, settle } = fakeEditor(HR, 'chatgpt-stale');
    const all = [...NANO_ITEMS, item('PERSON', 'Priya Shah')];
    expect(await guardedSubmit(editor, mask(HR, all).masked, all, [], settle)).toBe('stale');
    expect(sent).toEqual([]);
  });

  it('a box that already reads clean but whose site state is stale is never sent by a later Enter', async () => {
    // After a stale write the DOM is clean; guardedSubmit alone can't see the stale state, so content.ts locks sends
    // (the "suspect" flag). Here we only check the guard refuses when send isn't ready for the box it sees.
    const { editor, sent, settle } = fakeEditor('', 'chatgpt-stale');
    const masked = mask(HR, ALL).masked;
    editor.write(masked); // DOM clean, state empty
    expect(await guardedSubmit(editor, masked, ALL, [], settle)).toBe('mismatch');
    expect(sent).toEqual([]);
  });

  it('editor rejects the write: never submits', async () => {
    const { editor, sent, settle } = fakeEditor(HR, 'rejects');
    expect(await guardedSubmit(editor, mask(HR, ALL).masked, ALL, [], settle)).toBe('stale');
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
