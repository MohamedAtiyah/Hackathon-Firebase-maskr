import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'vite';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Invariant #1, end to end: the real built extension on a page with a real ProseMirror editor.
// Needs Chrome for Testing (branded Chrome ignores --load-extension). Set CHROME_PATH or install one with
// `npx playwright install chromium`.

const DIST = resolve(__dirname, '../dist-e2e'); // built by `npm run build:e2e` (open shadow root)
const HR = 'Draft a formal warning for Jordan Ellis (ID EMP-48213, salary $72,400). He missed 6 shifts while recovering from knee surgery. His manager Priya Shah wants it fair but firm.';
const RAW = ['Jordan Ellis', 'EMP-48213', '72,400', 'knee surgery', 'Priya Shah', 'jordan@example.com'];
// Medium risk without Nano (no health detail), so Auto route allows the cloud.
const MEDIUM = 'Email jordan@example.com: Jordan Ellis (ID EMP-48213) asked about next week. His manager Priya Shah agrees.';

function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const dirs = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of dirs) {
    const p = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (existsSync(p)) return p;
  }
  throw new Error('No Chrome for Testing found; set CHROME_PATH');
}

let ctx: BrowserContext;
let html: string;

beforeAll(async () => {
  const out = await build({
    configFile: false, logLevel: 'silent',
    build: { write: false, lib: { entry: resolve(__dirname, 'fixture.ts'), formats: ['iife'], name: 'fx' }, minify: false },
  });
  const js = (Array.isArray(out) ? out[0] : out as any).output[0].code as string;
  html = `<!doctype html><html><body>
    <textarea style="display:none"></textarea>
    <div id="thread"></div>
    <form onsubmit="return false"><div id="composer"></div><button type="button" id="send" data-testid="send-button">Send</button></form>
    <script>${js}</script></body></html>`;
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'maskr-e2e-')), {
    executablePath: chromePath(),
    headless: false, // extensions need a headed (or new-headless) browser
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--headless=new'],
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await ctx.route('https://chatgpt.com/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
}, 60_000);

afterAll(async () => { await ctx?.close(); });
afterEach(({ task }) => { if (task.result?.state === 'fail') console.log(lastLogs.join('\n')); });
let lastLogs: string[] = [];

async function openChat(query = ''): Promise<Page> {
  const page = await ctx.newPage();
  const logs: string[] = [];
  page.on('console', (m) => m.text().includes('[maskr]') && logs.push(m.text()));
  lastLogs = logs;
  page.on('pageerror', (e) => logs.push('pageerror ' + e.message));
  await page.goto(`https://chatgpt.com/${query}`);
  await page.waitForFunction(() => !!document.querySelector('maskr-root'), null, { timeout: 10_000 });
  await page.waitForTimeout(300);
  return page;
}

async function paste(page: Page, text: string) {
  await page.click('#prompt-textarea');
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    document.querySelector('#prompt-textarea p')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

const sent = (page: Page) => page.evaluate(() => (window as any).sent as string[]);

async function shadowClick(page: Page, label: string) {
  // The panel is in a closed shadow root; click by visible text via the accessibility tree.
  await page.getByRole('button', { name: label, exact: true }).click();
}

describe('extension on a real ProseMirror composer', () => {
  it('first paste on a fresh page is caught, and the raw text never reaches the editor state', async () => {
    const page = await openChat();
    await paste(page, HR);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as any).pmText())).not.toContain('Jordan Ellis');
    await page.close();
  }, 60_000);

  it('without Nano, the HR sentence (health detail) scores high and Send masked is disabled', async () => {
    const page = await openChat();
    await paste(page, HR);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    await expect.poll(() => page.getByRole('button', { name: 'Send masked', exact: true }).isDisabled()).toBe(true);
    expect(await sent(page)).toEqual([]);
    await page.close();
  }, 60_000);

  it('Send masked sends only masked text (state, not just DOM), and the reply is restored', async () => {
    const page = await openChat();
    await page.evaluate(() => (window as any).setDraft('Earlier draft line.')); // ChatGPT restores drafts
    await paste(page, MEDIUM);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(500);
    await shadowClick(page, 'Send masked');
    await page.waitForFunction(() => (window as any).sent.length > 0, null, { timeout: 10_000 });
    const out = await sent(page);
    for (const v of RAW) expect(out[0]).not.toContain(v);
    expect(out[0]).toContain('[PERSON_1]');
    expect(out[0]).toContain('Earlier draft line.');
    await page.waitForFunction(() => document.querySelector('[data-message-author-role="assistant"]')?.textContent?.includes('Jordan Ellis'), null, { timeout: 5000 });
    await expect.poll(() => lastLogs.some((l) => l.includes('send confirmed: the site received masked text only'))).toBe(true);
    await page.close();
  }, 60_000);

  it('raw Enter and raw Send click never send detected items', async () => {
    const page = await openChat();
    await page.evaluate((t) => (window as any).setDraft(t), HR); // typed / draft-restored text, no paste
    await page.click('#prompt-textarea');
    await page.keyboard.press('Enter');
    await page.click('#send');
    await page.waitForTimeout(1500);
    expect(await sent(page)).toEqual([]);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    await page.close();
  }, 60_000);

  it('a paste puts the masked text in the box by itself, and the site\'s own Enter sends only that', async () => {
    const page = await openChat();
    await paste(page, MEDIUM);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    const box = await page.evaluate(() => (window as any).pmText() as string);
    expect(box).toContain('[PERSON_1]');
    for (const v of RAW) expect(box).not.toContain(v);
    expect(await sent(page)).toEqual([]); // placed, not sent
    await page.click('#prompt-textarea');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).sent.length > 0, null, { timeout: 10_000 });
    const out = await sent(page);
    expect(out).toEqual([box]);
    await expect.poll(() => lastLogs.some((l) => l.includes('send confirmed'))).toBe(true);
    await page.close();
  }, 60_000);

  it('raw text typed after the masked paste is not sent by Enter', async () => {
    const page = await openChat();
    await paste(page, MEDIUM);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    await page.click('#prompt-textarea');
    await page.keyboard.press('End');
    await page.keyboard.type(' Also tell bob@example.com.');
    await page.keyboard.press('Enter');
    await page.getByText('bob@example.com', { exact: true }).first().waitFor({ timeout: 20_000 });
    expect(await sent(page)).toEqual([]);
    await page.close();
  }, 60_000);

  it('chatgpt.com stale state: Send masked sends nothing, Enter stays blocked, and a real ⌘A ⌘V of the masked text unlocks a safe send', async () => {
    const page = await openChat('?stale=1');
    await paste(page, MEDIUM);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(500);
    await shadowClick(page, 'Send masked');
    await page.getByText("Couldn't mask safely, nothing was sent.").waitFor({ timeout: 10_000 });
    expect(await sent(page)).toEqual([]);
    // The bug: the box now *shows* masked text; pressing the site's own Enter / Send must still send nothing.
    await page.click('#prompt-textarea');
    await page.keyboard.press('Enter');
    await page.click('#send', { force: true });
    await page.waitForTimeout(500);
    expect(await sent(page)).toEqual([]);
    // The user's own paste of the masked text (trusted) updates the site's state.
    await page.click('#prompt-textarea');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('ControlOrMeta+V');
    await expect.poll(() => lastLogs.some((l) => l.includes('sends unlocked')), { timeout: 5000 }).toBe(true);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).sent.length > 0, null, { timeout: 10_000 });
    const out = await sent(page);
    for (const v of RAW) expect(out[0]).not.toContain(v);
    expect(out[0]).toContain('[PERSON_1]');
    await page.close();
  }, 60_000);

  it('typing in the panel field goes to the panel, not the composer', async () => {
    const page = await openChat();
    await paste(page, HR);
    await page.getByRole('dialog').waitFor({ timeout: 20_000 });
    await page.getByRole('dialog').waitFor();
    const before = await page.evaluate(() => (window as any).pmText());
    await page.getByPlaceholder('Text to mask').click();
    await page.keyboard.type('shifts');
    expect(await page.evaluate(() => (window as any).pmText())).toBe(before);
    await expect.poll(() => page.locator('maskr-root .original').textContent()).toContain('Jordan Ellis');
    await shadowClick(page, 'Add item');
    await page.getByText('shifts', { exact: true }).first().waitFor({ timeout: 3000 });
    await page.close();
  }, 60_000);
});
