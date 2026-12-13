# Karo — the page

One screen. A mic, what it heard, what Chrome is doing, and a gate that holds
until a person says yes. No routing, no settings, no accounts.

```
web/
  index.html      the whole page
  styles.css      the design: one accent, hairlines, three typefaces
  main.ts         state, rendering, microphone, gate, fixtures
  contract.ts     the event shapes shared with the engine
  link.ts         SocketLink (real engine) and MockLink (scripted engine)
  mock.ts         the demo scripts, MockRecognizer, WebSpeechRecognizer
  speech.d.ts     Web Speech API types (not in TypeScript's DOM lib)
  app.js          built bundle — committed, so the page runs with no build
  build.mjs       esbuild bundle
  serve.mjs       static server, no dependencies
```

## Run it

```bash
node serve.mjs                 # http://127.0.0.1:5173 — mock engine, no server needed
```

Or open `index.html` straight from disk. `app.js` is a single bundled script
with no imports, so it works over `file://` (fonts included, they are local).

Against the real engine:

```
http://127.0.0.1:5173/?live=ws://127.0.0.1:8787/ws
```

Then the page uses the browser's speech recognition and the engine's socket.
Firefox has no speech recognition; the page says so and offers the typed path.

## Change it

```bash
npm install                    # esbuild + typescript, both dev-only
npm run build                  # main.ts → app.js
npm run typecheck              # tsc --noEmit, strict
```

## Keys

| Key | Where | Does |
| --- | --- | --- |
| `Space` | page | start / stop listening |
| `Tab` | page | mic → typed fallback → gate |
| `←` `→` | gate | choose between stop and confirm |
| `Enter` | gate | the focused choice |
| `Esc` | gate | stop. Always the safe way out |

The gate opens with focus on the card itself, not on a button, so a stray
`Enter` cannot spend money. The first `Tab` lands on **No, stop**.

## Every state, on demand

`?state=<name>` paints a state with no engine and no timers. Used for the
screenshots and for reviewing a state without reproducing it.

`idle` `listening` `thinking` `denied` `dead` `failed` `gate` `gate-money`
`refused` `speaking` `done`

Mock runs, end to end with real timing: `?mock=pnr` (default), `?mock=bill`,
`?mock=failure`. `?mock=pnr&flaky=1` drops the link mid-run to show the dead
state honestly. `?motion=off` kills transitions, for screenshots.

## What is real and what is mocked

Real: the microphone, the transcript as words land, keyboard operation, the
gate, the connection state, the retry on a dropped socket, every pixel.

Mocked in `?mock=` mode: the steps and the gate come from `mock.ts`, which
speaks the same frames the engine does. `MockRecognizer` types out a Hinglish
sentence word by word so the listening state is reproducible on a laptop with
no mic permission.

A step is only ever marked done by a `step.verify` frame with `ok: true`. The
page never infers a pass from a step having started, and a failed check stays
failed on screen with the page's own words.
