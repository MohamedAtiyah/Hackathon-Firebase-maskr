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

## Where Firebase is called

- **Firebase AI Logic**: [`packages/core/src/ai.ts`](packages/core/src/ai.ts) (`getAI`, `getGenerativeModel`, `InferenceMode.ONLY_ON_DEVICE` / `PREFER_IN_CLOUD`, `responseConstraint`, `initializeDeviceModel`). Used by [`apps/web/src/fb.ts`](apps/web/src/fb.ts).
- **App Check**: [`packages/core/src/firebase.ts`](packages/core/src/firebase.ts) `initFirebase()` (reCAPTCHA Enterprise on the web, debug token on localhost).
- **Remote Config + Firestore policy**: `loadPolicy()` / `publishPolicy()` in the same file.
- **Firestore stats**: `recordStats()` (payload from `statsDelta()` in [`pipeline.ts`](packages/core/src/pipeline.ts): numbers only).
- **Auth**: Google sign-in in [`apps/web/src/fb.ts`](apps/web/src/fb.ts); team roles via `ensureTeam()`.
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

The first user to sign in becomes the admin of team `demo` (`VITE_TEAM_ID`); everyone after joins as a member.

## Demo scenarios (invented data)
1. **HR warning → cloud**: "Draft a formal warning for Jordan Ellis (ID EMP-48213, salary $72,400). He missed 6 shifts while recovering from knee surgery. His manager Priya Shah wants it fair but firm."
2. **Case file → on device**: "Summarize this case file: Ana Torres, passport X4419027, left Santa Rosa in March 2025 after threats from a local group…" (turn Wi-Fi off: still answered by Nano).
3. **Team policy**: admin adds "Project Falcon" as CODENAME → a member's prompt masks it as `[CODENAME_1]`; counters go up.

## Known limits
- Arabic gets the interface and pattern detection only: Chrome's on-device model supports en, es, ja, de, fr.
- Nano can miss items; that's why the review step exists.
- Firebase docs say `inferenceSource` is `"ON_DEVICE"`; the SDK value is `"on_device"`, so the code compares against the `InferenceSource` constant.
- The Chrome extension (`apps/extension`) is not built yet.

## License
Apache 2.0, see [LICENSE](LICENSE).
