import { leaks, type CustomTerm, type Entity } from '@maskr/core';

/** The site's prompt box, as the guard sees it. */
export interface Editor {
  read(): string;
  /** Replaces the whole box. */
  write(text: string): void | Promise<void>;
  /** Clicks the site's send button. Must only be called by guardedSubmit. */
  submit(): void;
}

export type SubmitResult = 'sent' | 'mismatch' | 'leak';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The only way Maskr submits a prompt. Editors like ProseMirror commit their own state a beat after the DOM
 * changes, so we write, wait for `settle`, then re-read what the editor really holds. Submit only if it is exactly
 * `text` and nothing in it would leak.
 */
export async function guardedSubmit(
  editor: Editor, text: string, entities: Entity[], terms: CustomTerm[], settle: () => Promise<void>,
): Promise<SubmitResult> {
  if (norm(editor.read()) !== norm(text)) {
    await editor.write(text);
    await settle();
  }
  const now = editor.read();
  if (norm(now) !== norm(text)) return 'mismatch';
  if (leaks(now, entities, terms).length) return 'leak';
  editor.submit();
  return 'sent';
}
