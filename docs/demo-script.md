# Demo script (under 3 minutes, English)

All names and data are invented.

**Before recording**: do one dry run of every scenario (with Gemini Nano the HR sentence may score above the
threshold and stay on device; that's fine, just say so). Gemini Nano shows "ready" in the workspace header. Extension
loaded unpacked; chatgpt.com open. Have `memo.docx` (an invented HR memo) on the desktop. Sign in as the team admin.

## 0:00 – 0:20 Problem and promise
"Teams paste HR cases and client files into cloud AI. Maskr redacts on your device, reasons in the cloud, and
restores locally." Landing page: You type → Cloud sees → You get.

## 0:20 – 0:55 Extension on chatgpt.com (the main product)
Paste:
> /pm Plan the Project Falcon launch with Jordan Ellis and his manager Priya Shah.

The text stays in the box as written; the Maskr panel opens: Rules switched to **Project management**, items found,
"Cloud OK". Your message vs "The cloud will see". Press Enter: nothing happens (blocked). Click **Send masked**: the box
now holds placeholders and ChatGPT receives only those. Its reply shows the real names restored in teal, in place.
Popup: rules picker, today's counts, build id.

## 0:55 – 1:45 Workspace composer: HR letter → email
Composer → **Use the HR example** → Check. Point out highlighted items, risk meter with the reason, route badge.
Continue → "The cloud will see" → **Ask Gemini**. Restore step: real names, ID and salary back in teal, "answered by
gemini-3.5-flash-lite". **Open as email draft** → To / Subject / Body ready. The run appears in the sidebar under
Composer: open it, then open its **Privacy report**: "0 unmasked values sent to the cloud", counts, timeline, JSON export.

## 1:45 – 2:10 High risk stays on device
New prompt with `/hr`:
> /hr Jordan Ellis is off after knee surgery; draft a note to his team.

HR rules keep health details on the device: the route says On-device only, copying is off, **Answer on device** uses
Gemini Nano (turn Wi-Fi off to show it). Report: nothing left the device.

## 2:10 – 2:35 Documents
Documents → choose `memo.docx` → review items → **Download masked file**. Open it: same layout, names replaced with
`[PERSON_1]`. Restore section: masked file + `.maskr-map.json` → original back.

## 2:35 – 2:50 Rules and team policy
Rules: presets, HR's "always keep on device". Team policy (admin): add a codename, publish; "stricter wins".

## 2:50 – 3:00 Close
"Firebase AI Logic hybrid inference: on-device only for anything raw, cloud only for masked text. Redact on-device.
Reason in the cloud. Restore locally."
