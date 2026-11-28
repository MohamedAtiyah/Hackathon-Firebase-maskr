// Per-site selectors in one place: AI site DOMs change often. When one breaks, the content script
// falls back to the review panel + copying the masked text to the clipboard.
export interface SiteConfig {
  label: string;
  input: string;
  send: string | null;
  reply: string;
}

export const SITES: Record<string, SiteConfig> = {
  'chatgpt.com': {
    label: 'ChatGPT',
    // Only the visible ProseMirror editor; ChatGPT also has a hidden <textarea> that must never be targeted.
    input: 'div.ProseMirror[contenteditable="true"], #prompt-textarea[contenteditable="true"]',
    send: 'button[data-testid="send-button"], #composer-submit-button',
    reply: '[data-message-author-role="assistant"]',
  },
  'gemini.google.com': {
    label: 'Gemini',
    input: 'rich-textarea div[contenteditable="true"], div.ql-editor[contenteditable="true"]',
    send: 'button.send-button, button[aria-label*="Send" i]',
    reply: 'model-response, message-content',
  },
  'claude.ai': {
    label: 'Claude',
    input: 'div.ProseMirror[contenteditable="true"]',
    send: 'button[aria-label="Send message" i], button[aria-label*="Send" i]',
    reply: '.font-claude-response, .font-claude-message, [data-is-streaming]',
  },
  'mail.google.com': {
    label: 'Gmail',
    input: 'div[aria-label="Message Body"][contenteditable="true"], div[contenteditable="true"][g_editable="true"]',
    send: null, // never auto-send email; the user presses Send
    reply: 'div.a3s',
  },
};
