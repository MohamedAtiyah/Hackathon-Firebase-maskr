# maskr

**Redact on-device. Reason in the cloud. Restore locally.**

Cloud AI is better than on-device AI, but pasting an HR case or a client file into it sends names, IDs, salaries and health
details to a third party. Maskr finds those details **on your device** (regex + Gemini Nano through Firebase AI Logic),
scores how identifying the text still is after masking, and then either sends **placeholders only** to Gemini in the cloud
or keeps the whole task on the device. Replies are restored to the real values locally.

Built for #BuildHybridAI 2026 (Firebase AI Logic).

## Architecture

```mermaid
flowchart LR
  U[User prompt] --> P[Pattern engine<br/>regex + team terms]
  U --> N[Gemini Nano<br/>ONLY_ON_DEVICE<br/>entities + risk JSON]
  P --> R{Review step<br/>user can unmask / add}
  N --> R
  R -->|risk ≤ threshold| M[Mask → PERSON_1 …] --> C[Gemini cloud<br/>PREFER_IN_CLOUD] --> X[Restore tokens locally]
  R -->|risk > threshold| D[Gemini Nano<br/>ONLY_ON_DEVICE answer]
  X --> A[Answer + Sent to cloud badge]
  D --> A2[Answer + On device badge]
  M -. counts only .-> F[(Firestore stats)]
  RC[Remote Config defaults] --> POL[Team policy]
  FS[(Firestore teams/id/policy/current)] -->|override| POL
  POL --> P & N & R
```

## Inference modes

| Task | Mode | Why |
| --- | --- | --- |
| Entity detection (JSON) | On-device only | Raw text must not leave the device |
| Risk scoring | On-device only | Same (one Nano call returns entities + risk) |
| Answer, risk at or below threshold | Cloud preferred, on-device fallback when offline | Better quality on text that is already masked |
| Answer, risk above threshold | On-device only (forced) | Re-identifiable even when masked |
| Restore tokens | Plain local code, no model | Deterministic |

## Repo layout

```
packages/core      detection patterns, Nano prompt + JSON validation, router, vault, mask/restore, i18n (Vitest tests)
apps/web           React website: landing, workspace, team policy admin
apps/extension     Chrome MV3 extension: popup, offscreen document (Firebase + Nano), content script
docs/              demo script
```

## Workflow (extension)

```mermaid
sequenceDiagram
  participant CS as Content script (chatgpt.com)
  participant SW as Service worker
  participant OD as Offscreen document (Firebase AI Logic)
  participant Site as AI site / cloud
  CS->>SW: analyze(raw text)
  SW->>OD: analyze (creates offscreen doc if needed)
  OD->>OD: patterns + Gemini Nano ONLY_ON_DEVICE
  OD-->>CS: items + risk
  CS->>CS: review panel (toggle / add items)
  alt Send masked
    CS->>Site: masked text typed into the box and submitted
    Site-->>CS: reply with [PERSON_1]…
    CS->>CS: MutationObserver restores tokens in place (teal)
  else Keep on device
    CS->>OD: answerLocal (Nano ONLY_ON_DEVICE)
    OD-->>CS: answer shown in the panel
  end
```

The Prompt API isn't available in workers, so Firebase and Nano run in an **offscreen document**, not the service worker
or the content script. Per-site selectors live in [`apps/extension/src/sites.ts`](apps/extension/src/sites.ts); if one
breaks, Maskr shows the panel and copies the masked text to the clipboard instead of sending anything raw.

## Where Firebase is called

- **Firebase AI Logic**: [`packages/core/src/ai.ts`](packages/core/src/ai.ts) (`getAI`, `getGenerativeModel`, `InferenceMode.ONLY_ON_DEVICE` / `PREFER_IN_CLOUD`, `responseConstraint`, `initializeDeviceModel`). Used by [`apps/web/src/fb.ts`](apps/web/src/fb.ts) and [`apps/extension/src/offscreen.ts`](apps/extension/src/offscreen.ts).
- **App Check**: [`packages/core/src/firebase.ts`](packages/core/src/firebase.ts) `initFirebase()` (reCAPTCHA Enterprise on the web, debug token on localhost).
- **Remote Config + Firestore policy**: `loadPolicy()` / `publishPolicy()` in the same file.
- **Firestore stats**: `recordStats()` (payload from `statsDelta()` in [`pipeline.ts`](packages/core/src/pipeline.ts): numbers only).
- **Auth**: Google sign-in in [`apps/web/src/fb.ts`](apps/web/src/fb.ts) (popup) and in the extension via
  `chrome.identity` → `signInWithCredential` ([`background.ts`](apps/extension/src/background.ts), [`offscreen.ts`](apps/extension/src/offscreen.ts)); team roles via `ensureTeam()`.
- Security rules: [`firestore.rules`](firestore.rules).

### Policy publishing (honest version)
Client SDKs can't publish Remote Config templates. So Remote Config holds project-wide **defaults**
(`risk_threshold`, `entity_types_enabled`, `custom_terms`, `detection_prompt_version`, `cloud_model`), and the admin's
**Publish policy** button writes `teams/{teamId}/policy/current` in Firestore, which clients read as an override.
Only admins can write it (see rules).

## Privacy invariants (tested in `packages/core/test`)
1. Detection and scoring use `ONLY_ON_DEVICE`; `detect()` also throws if the response didn't come from the device.
2. No Nano → "Patterns only" warning, regex/team-term masking, and a high-risk or Device-only prompt is refused rather than sent.
3. The vault (token → value) lives in React state / memory only.
4. Firestore gets counters keyed by entity type. Rules allow increment-only numeric fields and `unmasked` must stay 0.
5. A review step with highlighted items, toggles and "add item" comes before every send. `assertMasked()` blocks a send if an enabled value survived.

## Setup

1. Create a Firebase project. Add a Web app; copy its config into `.env` (`cp .env.example .env`).
2. **AI Logic**: Firebase console → AI Logic → Get started → **Gemini Developer API** (no billing).
3. **Auth**: enable the Google provider. Add `localhost` to authorized domains.
4. **Firestore**: create a database, then `npx firebase-tools deploy --only firestore:rules`.
5. **Remote Config** (optional): add the five keys above; the code has the same defaults.
6. **App Check**: register the web app with a reCAPTCHA Enterprise key (`VITE_RECAPTCHA_ENTERPRISE_KEY`) and enforce
   it for AI Logic. For localhost, set `VITE_APPCHECK_DEBUG_TOKEN=true`, open the app, copy the
   `Firebase App Check debug token` from the console and add it under App Check → Apps → Manage debug tokens. Then put that
   token string in `.env` so it stays the same. **Judges**: do the same with your own project, or ask us for a debug token.
7. **Gemini Nano**: Chrome 148+ on Windows 10/11, macOS 13+, Linux or Chromebook Plus; GPU with more than 4 GB VRAM
   (or 16 GB RAM + 4 cores); 22 GB free disk. If needed enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`.
   Click **Download Gemini Nano** in the app header; check `chrome://on-device-internals`.
8. `npm install`, `npm test`, `npm run dev` → http://localhost:5173

### Load the extension
1. `npm run build:ext`
2. `chrome://extensions` → Developer mode → **Load unpacked** → `apps/extension/dist`
3. App Check: the extension can't load reCAPTCHA, so set `VITE_APPCHECK_DEBUG_TOKEN` to a registered debug token
   (same one as the web app is fine) before building.
4. Sign-in (optional; needed for team policy from Firestore and team counters): in Google Cloud console → Credentials,
   create an OAuth client of type **Chrome extension** with the extension's ID, put it in `VITE_EXT_OAUTH_CLIENT_ID`,
   rebuild. Without sign-in the extension uses Remote Config defaults and keeps counts locally.
5. Open chatgpt.com, paste a prompt with private details, press Enter.

### Tests
- `npm test`: core unit tests plus the extension's submit-guard tests (privacy invariant #1 against a fake editor).
- The content script logs `[maskr] content script ready, build <version>+<commit>.<time>` so you can tell which build
  Chrome is running.
- `npm -w @maskr/extension run test:e2e`: loads the **real built extension** in Chrome for Testing (branded Chrome
  ignores `--load-extension`) on a page served as `https://chatgpt.com/` with a **real ProseMirror editor** whose Send
  button transmits ProseMirror's state. Checks: a paste never reaches the editor raw, raw Enter/Send are blocked,
  Send masked transmits only tokens, the reply is restored, panel typing stays in the panel, and in a `?stale=1` mode that mimics chatgpt.com (the site's copy of the prompt
  only follows real keystrokes/pastes) Send masked sends nothing, Enter stays blocked, and a real ⌘A ⌘V unlocks. Uses a cached Playwright
  Chromium or `CHROME_PATH`. Gemini Nano isn't available there, so it runs in patterns-only mode.

### How the extension keeps raw text out of the site
1. A paste into the prompt box is caught **before** it lands (window, capture phase) and checked from the clipboard
   text; the raw text never enters the site's editor. The **masked** version is put in the box and the review panel
   opens, listing what was hidden. Nothing is sent until you press Send masked or the site's own send button.
   Above the risk threshold nothing goes in the box: only "Keep on device" is offered.
2. Masked text goes in through the editor's own paste handler (a synthetic paste with a `DataTransfer`), so the
   editor's state gets it, not just its DOM.
3. Every send goes through `guardedSubmit`. The visible text can't prove what the site will send, so it first
   clears the box and checks that the site's own send button turns **off** (proof that the site's state follows our
   edits). Then it types the masked text (`execCommand('insertText')`), waits 300 ms, and submits only if the box holds
   exactly the masked text, `leaks()` finds nothing, and send is enabled.
   If the site's state didn't follow, nothing is sent: "Couldn't mask safely, nothing was sent". The masked text goes
   on the clipboard, and **every send stays blocked** until you paste it yourself (⌘A, ⌘V), which the site always takes.
4. After sending, Maskr reads the new user message on the page. If any real value is in it, it shows a red alert.

The first user to sign in becomes the admin of team `demo` (`VITE_TEAM_ID`); everyone after joins as a member.

## Demo scenarios (invented data)
1. **HR warning → cloud**: "Draft a formal warning for Jordan Ellis (ID EMP-48213, salary $72,400). He missed 6 shifts while recovering from knee surgery. His manager Priya Shah wants it fair but firm."
2. **Case file → on device**: "Summarize this case file: Ana Torres, passport X4419027, left Santa Rosa in March 2025 after threats from a local group…" (turn Wi-Fi off: still answered by Nano).
3. **Team policy**: admin adds "Project Falcon" as CODENAME → a member's prompt masks it as `[CODENAME_1]`; counters go up.

## Known limits
- Arabic gets the interface and pattern detection only: Chrome's on-device model supports en, es, ja, de, fr.
- Nano can miss items; that's why the review step exists.
- Firebase docs say `inferenceSource` is `"ON_DEVICE"`; the SDK value is `"on_device"`, so the code compares against the `InferenceSource` constant.
- Extension on chatgpt.com is the primary target; Gemini, Claude and Gmail selectors are best-effort. Gmail never
  auto-sends: Maskr fills in the masked text and you press Send.
- The extension restores tokens in the assistant's reply, not in your own sent message bubble (that keeps the tokens).
- One Nano call returns both entities and the risk score (the table lists them as two tasks; both are on-device only).
- The team is an open demo team: any signed-in user can join `demo` as a member.

## Stubs and not yet verified
- Not yet run against a live Firebase project: the code builds and the core tests pass, and the web UI was checked in
  patterns-only mode, but Nano detection, cloud answers, Firestore rules and Remote Config need a real project.
- The extension was tested end to end against a real ProseMirror editor, but chatgpt.com itself leaked in an earlier
  build (fixed by the paste-hold design above; needs re-confirming on the live site). The after-send check is the
  backstop that reports a leak if the live site behaves differently.
- Text typed (not pasted) is in the site's editor before Maskr sees it; it is never *sent* raw, but the page can read it.
- Patterns-only risk is a heuristic: the HR demo scores 80 without Nano (health detail), so it stays on device.
- No Cloud Function: policy publishing is the Firestore override described above.

## License
Apache 2.0, see [LICENSE](LICENSE).
