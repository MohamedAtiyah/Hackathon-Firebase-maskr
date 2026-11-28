# Demo script (under 3 minutes, English)

All names and data are invented.

**Before recording**: Gemini Nano shows "ready" in the app header; signed in as the team admin in one Chrome
profile and as a member in another (or the same account for a solo demo); extension loaded unpacked; chatgpt.com open.

## 0:00 – 0:20 Problem and promise
"Teams paste HR cases and client files into cloud AI. Maskr redacts on your device, reasons in the cloud,
and restores locally." Show the landing page's You type → Cloud sees → You get card.

## 0:20 – 1:00 Scenario 1: HR warning, masked → cloud
Workspace, Auto route. Paste:
> Draft a formal warning for Jordan Ellis (ID EMP-48213, salary $72,400). He missed 6 shifts while recovering
> from knee surgery. His manager Priya Shah wants it fair but firm.

Click **Check**. Point out: items highlighted, source Nano vs Pattern, risk meter under the threshold, "The cloud will
see" preview with `[PERSON_1]`, `[ID_1]`, `[MONEY_1]`, `[HEALTH_1]`. Click **Send masked**. The answer shows the coral
**Sent to cloud** badge, teal restored names, "N values restored locally", and the route line.
Right rail: "Detection + risk: on-device only".

## 1:00 – 1:40 Scenario 2: case file, high risk → on device, Wi-Fi off
Turn Wi-Fi off. Paste:
> Summarize this case file: Ana Torres, passport X4419027, left Santa Rosa in March 2025 after threats from a local
> group, and now lives with her sister near the bus depot.

Risk lands above 70: **Send masked** is disabled with the reason ("could identify someone even when masked").
Click **Keep on device**: Gemini Nano answers with Wi-Fi off. Teal **On device** badge.

## 1:40 – 2:20 Scenario 3: team policy
Team policy page (admin): add "Project Falcon" as CODENAME, move the threshold, **Publish policy**.
Note "Counts only, prompt text never stored." As a member, prompt "Status update on Project Falcon for the board"
→ masked as `[CODENAME_1]`. Back on the admin page, the counters went up.

## 2:20 – 2:50 Extension on chatgpt.com
Popup: protection on, Gemini Nano ready, today's counts, per-site toggles, policy name + sync time.
On chatgpt.com paste scenario 1 and press Enter: "maskr · N items found" panel → **Send masked** →
ChatGPT receives tokens; its reply has the real names restored in teal in place.

## 2:50 – 3:00 Close
"Firebase AI Logic hybrid inference: on-device only for anything raw, cloud only for masked text.
Redact on-device. Reason in the cloud. Restore locally."
