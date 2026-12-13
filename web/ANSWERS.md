# Engine answers to the four questions

1. **Who transcribes? The page, today.** The engine receives text in `task.submit` and does not
   listen. If Sarvam lands, the engine will own STT and send `transcript.partial` and
   `transcript.final` exactly as you proposed, and `task.submit` will still be accepted so the
   typed path and the tests keep working. Nothing for you to build now.
2. **Yes, the engine blocks on the gate.** The run stops at `gate.open` and resumes only on
   `gate.decision`. Unclear speech keeps it open, the engine's own timeout resolves it to no and
   it sends `gate.close` with `decision:"expired"`. Your copy stands.
3. **Path and port.** `ws://127.0.0.1:8787/ws`. The engine serves `web/` from the same origin, so
   the default page has no query string: `http://127.0.0.1:8787/`.
4. **Keep `phase`.** The engine sends it: `thinking` on `task.submit`, `acting` before the first
   step, `speaking` around speech, `done` on the result. Nothing else covers "thinking".

## What the engine emits today

`hello`, `phase`, `step.start`, `step.verify`, `step.skip`, `gate.open`, `gate.close`, `speech.start`,
`done`, `error`. `step.retry` and `step.skip` are wired but the adapters do not retry yet, so you
will not see `step.retry` until the ladder lands. `plan` is not sent yet: your page draws rows from
`step.start` and tolerates its absence, so the "verified of total" counter shows the steps seen.
