# The frames the page needs from the engine

`web/` is built against this and nothing else. `contract.ts` is the typed version;
`mock.ts` is a working reference implementation of it, so the shapes below are
already exercised by the page you can open right now.

**Transport.** One WebSocket, JSON text frames, one socket per page.
Page → engine: commands. Engine → page: events. The page ignores any `type` it
does not know, so the engine can add frames without breaking a deployed page.

**The split.** The page owns the microphone, the transcript, the confirm gate and
every pixel. The engine owns Chrome, the step ladder and verification. The page
never drives a browser; the engine never renders.

## A run, in order

```
page  → { "type": "task.submit", "text": "ConfirmTKT pe PNR 4582197364 ka status dekh lo", "source": "voice" }

srv   → { "type": "phase", "phase": "thinking" }
srv   → { "type": "plan", "taskId": "task-pnr", "steps": [ { "id": "s1", "label": "Open a Chrome window" }, … ] }
srv   → { "type": "phase", "phase": "acting" }

srv   → { "type": "step.start",  "id": "s1", "detail": "launching chromium" }
srv   → { "type": "step.verify", "id": "s1", "ok": true, "evidence": "window up · local profile" }

srv   → { "type": "step.start",  "id": "s3", "detail": "typing 4582197364" }
srv   → { "type": "step.retry",  "id": "s3", "attempt": 2, "of": 3, "reason": "the field was re-rendered mid-type, value read back empty" }
srv   → { "type": "step.verify", "id": "s3", "ok": true, "evidence": "field reads 4582197364" }

srv   → { "type": "gate.open", "gate": {
            "id": "gate-pnr-1",
            "title": "Submit PNR 4582197364?",
            "amount": { "value": 1240, "currency": "INR" },        // omit when no money moves
            "facts": [ { "label": "What happens", "value": "…" },
                       { "label": "Where",       "value": "…" },
                       { "label": "After this",  "value": "…" } ],
            "confirmLabel": "Yes, submit the PNR",
            "cancelLabel":  "No, stop",
            "expiresAt": "2026-12-13T12:04:00.000+05:30",           // optional
            "irreversible": true } }                                 // optional, prints a note

page  → { "type": "gate.decision", "id": "gate-pnr-1", "decision": "confirmed", "at": "2026-12-13T12:03:22.412+05:30" }
srv   → { "type": "gate.close", "id": "gate-pnr-1", "decision": "confirmed" }

srv   → { "type": "step.verify", "id": "s5", "ok": true, "evidence": "Confirmed · B2 · seat 41 · 14 Feb" }
srv   → { "type": "phase", "phase": "speaking" }   → { "type": "speech.start" } … { "type": "speech.end" }
srv   → { "type": "done", "ok": true, "summary": "PNR 4582197364 is confirmed. Coach B2, seat 41, 14 February. Nothing was changed." }
```

## Events, field by field

| Event | Fields | What the page does |
| --- | --- | --- |
| `hello` | `sessionId`, `engine` | marks the link live |
| `phase` | `phase`: `idle` \| `listening` \| `thinking` \| `acting` \| `speaking` \| `done` \| `error`, `note?` | swaps the mic state word and ring |
| `plan` | `taskId`, `steps[{id,label}]` | stores labels and the total (`3 verified of 6`); draws nothing |
| `step.start` | `id`, `label?`, `detail?` | **creates the row now** and marks it running |
| `step.verify` | `id`, `ok`, `evidence?` | the only thing that can tick a row or cross it |
| `step.retry` | `id`, `attempt`, `of`, `reason` | running row, note under it |
| `step.skip` | `id`, `reason` | dash, dim label, reason as evidence |
| `gate.open` | the `gate` object above | shows the card, focus to the card, starts the countdown |
| `gate.close` | `id`, `decision` | closes the card, focus back to the mic |
| `speech.start` / `speech.end` | — | speaking state on / off |
| `notice` | `level`: `info` \| `warn`, `message` | one strip under the header |
| `error` | `code`, `message`, `recoverable` | a block in the hero: code, plain-language message, "run it again" |
| `done` | `ok`, `summary` | the result line under the mic, phase `done` |

Commands the page sends: `task.submit`, `gate.decision`, `cancel`.

## Rules the page holds you to

1. **No tick without `step.verify ok:true`.** A started step stays running until
   a verify lands. If the socket dies mid-step the pulse goes grey, not green.
2. **`step.start` is the row's birthday.** Nothing is drawn for a planned step,
   so the log cannot lag the browser by more than the frame.
3. **The gate blocks.** The page waits for `gate.decision` and sends nothing
   else. `expiresAt` only greys the buttons locally; the engine still owns the
   real timeout and should send `gate.close` with `decision:"expired"`.
4. **`evidence` is one human line**, ideally ≤ 110 characters: what was checked
   and what the page actually said (`"page says: account number not found (E-104)"`),
   not "success". It is set in mono under the step label.
5. **`amount.value` is rupees**, a plain number (`1240`), not paise, not a string.
   The page formats it `₹1,240`.
6. **`id`s are stable within a run** and unique. The page dedupes by id, so a
   repeated `step.start` on the same id is treated as a retry of that row.
7. **`error.message` is user-facing** and says what to do next. `code` is
   snake_case and machine-ish (`account_not_found`).

## Open questions for the engine — please answer these four

1. **Who transcribes?** I assumed the page (browser Web Speech, Chrome/Safari),
   and the engine receives text in `task.submit`. If the engine owns STT
   (Sarvam Saaras), the page needs `transcript.partial` / `transcript.final`
   frames and push-to-talk audio over the socket instead. Proposed:
   `{ "type":"transcript.partial", "id":"u1", "text":"…" }` and
   `{ "type":"transcript.final", "id":"u1", "text":"…", "confidence":0.82, "correctedFrom":"…" }`.
   Ten minutes of work on my side either way; I need the decision.
2. **Does the engine block on the gate?** My mock does: it stops its script at
   `gate.open` and continues when the decision arrives. If the engine instead
   pauses only the risky step, say so, because the copy on the card changes.
3. **Path and port.** The page defaults to `?live=ws://127.0.0.1:8787/ws`. Tell
   me the real one and I will make it the default so the demo URL has no query
   string.
4. **Is `phase` needed at all**, or would you rather the page derive it from
   `step.start` / `step.verify` / `gate.open` / `done`? I use `phase` for the mic
   and for "thinking" before the first step, which no other frame covers.
