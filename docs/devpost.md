# Devpost text (draft — you press Submit)

**Name**: Maskr
**Tagline**: Redact on-device. Reason in the cloud. Restore locally.

## Inspiration
People paste HR cases, client files and medical notes into cloud AI because it's the best tool they have. Every paste
hands names, IDs, salaries and health details to a third party.

## What it does
Maskr is a Chrome extension and a workspace. It finds private details on your device with regex and Gemini Nano
(Firebase AI Logic, on-device only), scores how identifying the text still is, and then either sends placeholders like
`[PERSON_1]` to Gemini in the cloud or keeps the whole task on the device. Replies are restored to the real values
locally, with plain code. On ChatGPT your text stays as you wrote it until you press Send masked. Rule profiles
(`/pm`, `/email`, `/hr`) and a team policy decide what gets masked and what never leaves the device. The workspace adds
a composer with history, privacy reports, and DOCX/TXT/CSV masking that keeps the document's formatting.

## How we built it
Firebase AI Logic hybrid inference: `ONLY_ON_DEVICE` for detection and risk, `PREFER_IN_CLOUD` for masked prompts only,
`ONLY_ON_DEVICE` for high-risk answers. App Check, Auth, Firestore (counts and entity types only, enforced by rules),
Remote Config defaults. TypeScript monorepo: shared core, shared design tokens, React workspace, MV3 extension with an
offscreen document for the Prompt API.

## Challenges
ChatGPT's editor showed our masked text while its own state still held the original. We now prove the site's state
follows our edit (clear the box, check that Send turns off) before writing and sending, and check the sent message
afterwards. A real-ProseMirror end-to-end test suite guards it.

## What's next
PDF redaction, Remote Config publishing through a Cloud Function, custom profiles in the extension.
