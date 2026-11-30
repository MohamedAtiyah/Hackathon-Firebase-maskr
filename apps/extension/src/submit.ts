import { leaks, type CustomTerm, type Entity } from '@maskr/core';

/** The site's prompt box, as the guard sees it. */
export interface Editor {
  read(): string;
  /** Empties the whole box through the editor (not the DOM). */
  clear(): void | Promise<void>;
  /** Types `text` into the (empty) box through the editor. */
  write(text: string): void | Promise<void>;
  /** The site's live send button exists and is enabled: the site's own state holds a non-empty prompt. */
  sendReady(): boolean;
  /** Clicks the site's send button. Must only be called by guardedSubmit. */
  submit(): void;
}

/**
 * sent: submitted, and every check passed.
 * stale: the site's state didn't follow our edit (send stayed enabled on an empty box). Nothing sent.
 * mismatch: the box didn't end up holding exactly `text`, or send never became ready. Nothing sent.
 * leak: the box still holds something private. Nothing sent.
 */
export type SubmitResult = 'sent' | 'stale' | 'mismatch' | 'leak';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The only way Maskr submits a prompt. The visible text of a rich editor can't prove what the site will send
 * (ChatGPT kept sending its own stale state while showing our masked text), so before writing we clear the box and
 * check that the site's send button turns off. That proves the site's state follows our edits. Then we write, wait,
 * and submit only if the box holds exactly `text`, nothing leaks, and send is enabled again.
 */
export async function guardedSubmit(
  editor: Editor, text: string, entities: Entity[], terms: CustomTerm[], settle: () => Promise<void>,
): Promise<SubmitResult> {
  if (leaks(text, entities, terms).length) return 'leak';
  if (norm(editor.read()) !== norm(text)) {
    await editor.clear();
    await settle();
    if (editor.read() !== '' || editor.sendReady()) return 'stale';
    await editor.write(text);
    await settle();
  }
  const now = editor.read();
  if (norm(now) !== norm(text)) return 'mismatch';
  if (leaks(now, entities, terms).length) return 'leak';
  if (!editor.sendReady()) return 'mismatch';
  editor.submit();
  return 'sent';
}
