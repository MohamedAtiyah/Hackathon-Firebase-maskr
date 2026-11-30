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
packages/core      detection patterns, Nano prompt + JSON validation, router, vault, mask/restore, rule profiles,
                   DOCX masking, i18n (Vitest tests)
packages/ui        design tokens (light/dark, Inter, radii, semantic colours) shared by the workspace and the extension
apps/web           React workspace: landing, composer, reports, documents, rules, team policy, settings, /privacy
apps/extension     Chrome MV3 extension: popup, offscreen document (Firebase + Nano), content script
docs/              demo script, Devpost text
```

## Workspace

A Notion-style app: sidebar with nested pages, breadcrumb, an 880 px reading column, light and dark themes. No sign-in
needed: guest mode keeps everything on the device. Routes are hash routes (`#/composer`, `#/composer/:id`, `#/reports`,
`#/reports/:id`, `#/documents`, `#/rules`, `#/rules/:id`, `#/team`, `#/settings`, `#/privacy`).

- **Composer** (write → review → ask → restore). Pick a rule profile or start with `/pm`, `/email`, `/hr`. Review shows the
  highlighted items, risk score with the reason and the route. Ask Gemini (masked, cloud) or Gemini Nano (on device when
  the risk or a forced type says so), or copy the masked text and paste another AI's reply. Restore swaps the tokens back
  with local code; unknown tokens stay visible with a warning. Then copy, open as an email draft (editable To / Subject /
  Body, then `mailto:`), or download .txt / .md.
- **History**: every run is a sidebar page holding the masked prompt and masked reply only (IndexedDB). Real values are in
  this tab's `sessionStorage` vault; reopen a session in another tab and it says "Restore unavailable: vault cleared".
- **Reports**: one privacy report per session (route, model, risk, counts by type, timeline, "0 unmasked values sent to
  the cloud", computed from the exact text that was sent) with JSON and print-to-PDF export (no text in either), plus a
  weekly overview.
- **Rules**: presets Project management (`/pm`, threshold 75, masks Project Falcon), Email (`/email`, 70) and HR (`/hr`,
  50, health and IDs always on device), plus your own (duplicate, edit, delete; synced to `users/{uid}/profiles` when
  signed in). **Stricter wins**: a profile can add types and terms or lower the threshold, never loosen the team policy
  (`applyProfile()` in [`profiles.ts`](packages/core/src/profiles.ts)).
- **Documents**: .docx, .txt, .md, .csv masked in the browser, nothing uploaded. DOCX keeps layout and run formatting
  even when Word split a name across runs ([`docs.ts`](packages/core/src/docs.ts)). You get the masked file and a
  `.maskr-map.json` (holds the real values, keep it private) that restores the file later.
- **Team policy** (admins): threshold, entity types, always-on-device types, custom terms, banner, weekly counts.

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

## Privacy invariants (tested in `packages/core/test` and the extension e2e)
1. Detection and scoring use `ONLY_ON_DEVICE`; `detect()` also throws if the response didn't come from the device.
2. No Nano → "Patterns only" warning, regex/team-term masking, and a high-risk, forced or Device-only prompt is refused rather than sent.
3. The vault (token → value) lives in memory (extension tab) or `sessionStorage` (workspace tab), never in Firestore, logs or URLs. Settings → Clear vault and the popup's Clear vault empty it.
4. Firestore gets counters keyed by entity type and per-session metadata (route, risk, counts, model). Rules allow only listed keys, increment-only numbers, and `unmasked` must stay 0. History text is local and masked.
5. A review step with highlighted items, toggles and "add item" comes before every send. `assertMasked()` blocks a send if an enabled value survived.
6. Restore is deterministic local code, never a model call.

## Live demo

**https://mohamedatiyah.github.io/Hackathon-Firebase-maskr/** (GitHub Pages, `gh-pages` branch, built with
`npm run build:pages`). Guest mode, no sign-in needed. The public build leaves out the App Check debug token, so:
pattern masking, Gemini Nano detection and on-device answers, history, reports, rules and documents work; cloud
answers need App Check (reCAPTCHA Enterprise key) and sign-in needs the github.io domain authorised in Firebase Auth.

## Setup

1. Create a Firebase project. Add a Web app; copy its config into `.env` (`cp .env.example .env`).
2. **AI Logic**: Firebase console → AI Logic → Get started → **Gemini Developer API** (no billing).
3. **Auth**: enable the Google provider. Add `localhost` to authorized domains.
4. **Firestore**: create a database, then `npx firebase-tools deploy --only firestore:rules` (redeploy after pulling: the rules now cover `users/{uid}`).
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
5. **Open in workspace**: the review panel's button (or the chip after sending) hands the masked prompt, the latest reply
   (masked again) and the tab's vault to the workspace as a composer session, where you restore and export it. It travels
   through `chrome.storage.session` and a bridge content script on the workspace origin (`VITE_WEB_URL`, default
   `http://localhost:5173`), never a URL, and each hand-off can be taken once.
6. Open chatgpt.com, paste a prompt with private details. Start it with `/pm`, `/email` or `/hr` to switch rules, or pick
   them in the panel ("Remember for this site") or the popup.

### Tests
- `npm test`: core unit tests plus the extension's submit-guard tests (privacy invariant #1 against a fake editor).
- The content script logs `[maskr] content script ready, build <version>+<commit>.<time>` so you can tell which build
  Chrome is running.
- `npm -w @maskr/extension run test:e2e`: loads the **real built extension** in Chrome for Testing (branded Chrome
  ignores `--load-extension`) on a page served as `https://chatgpt.com/` with a **real ProseMirror editor** whose Send
  button transmits ProseMirror's state. Checks: raw Enter/Send are blocked,
  Send masked transmits only tokens, the reply is restored, panel typing stays in the panel, and in a `?stale=1` mode that mimics chatgpt.com (the site's copy of the prompt
  only follows real keystrokes/pastes) Send masked sends nothing, Enter stays blocked, and a real ⌘A ⌘V unlocks. Uses a cached Playwright
  Chromium or `CHROME_PATH`. Gemini Nano isn't available there, so it runs in patterns-only mode.

### How the extension keeps raw text out of the site
1. You type or paste as usual; your text stays in the box as written. A paste opens the review panel at once; typed text
   is checked when you press Enter or Send. While the panel is open the site's send is blocked, and only **Send masked**
   replaces the box with placeholders and sends. Trade-off: until then the raw text is in the site's own editor, so the
   site's page can read it (or keep it as a draft) even though it is never submitted.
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
1. **HR letter, workspace**: composer → "Use the HR example" → review → Ask Gemini → Restore → Open as email draft with the real name, ID and salary.
2. **`/pm` on ChatGPT**: paste "/pm Plan the Project Falcon launch with Jordan Ellis." → Project Falcon and the name are masked, the trigger is stripped (e2e test).
3. **DOCX memo**: Documents → upload a memo → masked .docx keeps its formatting → restore it with the map.
4. **High-risk health text**: "/hr Jordan Ellis is off after knee surgery…" → forced on device, the report says 0 sent to the cloud.
5. **Team policy**: admin adds a codename or an always-on-device type → members get it on their next load.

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
- **PDF masking** is not built (neither redact-in-place nor text-only copy). The Documents page says so. No OCR.
- **Remote Config publishing from the admin page** needs a Cloud Function (Admin SDK), which needs the paid Blaze plan;
  not done. Policy is published as the Firestore override above; Remote Config holds defaults only. Admins are the
  team doc's `admins` list, not a custom claim.
- **Extension profiles** are the three presets; custom profiles made in the workspace don't reach the extension yet.
- **Not measured**: Lighthouse and axe scores, Core Web Vitals. No ESLint/Prettier config, no PWA manifest or service
  worker, no CSP/Hosting headers (the app isn't deployed to Hosting: the App Check debug token in `.env` would be built
  into the bundle). Document masking runs on the main thread, not a Web Worker. No ⌘K palette or right-hand details panel.
- Verified on real chatgpt.com: Send masked sends placeholders only (build `04de6bd`). Not re-checked on the live site
  after the rules picker was added (the e2e suite passes). Gemini, Claude and Gmail selectors are best-effort.
- Typed and pasted text is in the site's editor before you press Send masked; it is never *sent* raw, but the page can read it.
- Patterns-only risk is a heuristic: the HR demo scores 80 without Nano (health detail), so it stays on device.

## License
Apache 2.0, see [LICENSE](LICENSE).
