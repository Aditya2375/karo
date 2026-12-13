# Karo

**bolo, ho jayega.** You say a task in Hinglish. A real Chrome window opens, does it, and stops
before anything irreversible until you say haan.

Built for the Scaler x Wispr Flow "India Runs on Voice" finale, 13 December 2026.

**Site:** https://aditya2375.github.io/karo/ (a recorded run, because the agent drives your own Chrome and cannot run on a server).

```
npm install
./start.sh         # at the event: runs the engine and restarts it if it dies
npm start          # or just once, with a real Chrome window
npm test           # 19 tests, no network needed
npm run smoke      # headless end to end against the local biller
```

`npm start` needs Chrome installed. Nothing else, no key, no account.

## What it does today

| Task | Where | What happens |
|---|---|---|
| PNR status | confirmtkt.com, a real public page | Reads the number back digit by digit, you confirm or correct it by voice, then it fills the real form and reads the status out |
| Train running status | confirmtkt.com, real data | Same engine, different adapter |
| Anything else | the page you are on | The model plans it in the page's own vocabulary, the engine runs the steps one at a time and verifies each. If it cannot work it out, it says so: "I could not work that out on this page." It never fails silently, and it never pays, books, orders or deletes. |
| Bill payment | local mock biller in `mock/` | Fills the account and amount, reads the amount back, **stops at the confirm gate**, and only an explicit yes releases the payment |

## What it deliberately does not do

It does not book, and it never pays a real biller. IRCTC's terms prohibit automation, and a
booking flow needs an OTP in real time, so the first version is read-only on real sites and
money only on a local page. The value is completing a task the person cannot complete; the first
version of that is a task that cannot hurt anyone.

## How it works

```
mic -> speech -> planner -> task library -> Playwright -> real Chrome
                                   |              |
                                   |        verify every step
                                   +-> confirm gate -> single-use token -> irreversible step
```

1. **Speech.** The browser Web Speech API by default, behind an interface so a hosted codemix
   model (Sarvam Saaras) drops in with one line. Typed input stays as an escape hatch.
2. **Planner.** One model call turns the sentence into `{intent, slots, say}`, validated against
   what was actually said: a PNR or amount the model invents is thrown away. A rule planner is
   the default and the fallback, so a dead network costs phrasing, not function.
3. **Task library.** One adapter per target, each step with an ordered selector ladder and a
   post-condition. No model in this loop, so the same sentence takes the same path every time.
4. **Verification.** A step counts only if the page proves it: field value equals what we typed,
   URL matches, the expected node exists, the response arrived and was not an error. A step that
   cannot be verified is a failure, never a success.
5. **Confirm gate.** Only an explicit yes resolves it. Unclear speech keeps it waiting. Silence
   times out to no. A yes mints a single-use token that the bill service requires, so the gate is
   enforced on the server and cannot be bypassed by a stray click or a bug in the page.

The front end talks to the engine over one WebSocket. The message contract is in
[CONTRACT.md](CONTRACT.md).

## Two drivers, one task library

The adapters talk to a nine-call page interface, not to Playwright. That is what lets the same
PNR, train and bill tasks run either in a Chrome window the engine launched, or in the tab the
person already has open, through the browser extension (`extension/`). The switch is one line in
the agent; the adapters, the verification and the gate do not change.

Measured on the same task, same machine: 598 ms median through the local driver, 1008 ms median
through the extension's socket. The difference is the round trip per step, and it is reported as
its own number rather than folded into the local one.

## Why voice

Translation solves reading. Nothing solves completing. A Google-translated bill page still asks
you to find the account field, pick the right board, and hit pay. Voice is the shortest way to
state an outcome, and for an older or low-literacy user it is the only comfortable one.

## Honest limits

- Code-mixed Hinglish speech recognition runs at roughly 20-30% word error rate in a noisy room.
  Numbers are the highest-risk token, which is exactly why the agent reads the PNR back digit by
  digit and why money sits behind a gate.
- The browser's built-in speech engine is the weakest link. It is a placeholder for a codemix
  model, not a claim about accuracy.
- Two sites are supported. This is a task library, not a general browser agent, and the
  difference is deliberate: general agents are impressive in a blog post and unreliable on stage.
- `artifacts/karo-demo-fallback.mp4` is a recorded run for the case where the venue network dies.

## The extension

`extension/` is the shipped build: load it unpacked at chrome://extensions, press Ctrl+Shift+Space,
hold Space to talk, tap Space for hands-free. It drives the tab you already have open instead of a
window the engine launches, using the same task library, the same verification and the same gate.
Start the engine first (`npm start`), then the mark in the corner turns green.

MIT covers the whole repository, including `extension/`.

## Layout

```
src/            engine: server, app, planner, gate, page seam, remote page, adapters
extension/      the Chrome extension: the tab you already have open
web/            front end (owned separately); public/ is the reference UI
mock/           the local biller the money demo drives
tests/          parser, gate, end-to-end flows, and saved-DOM snapshot tests
fixtures/       real pages saved from the sites, so a site change fails a test not a demo
docs/           demo script
scripts/        capture screenshots, record the fallback, refresh fixtures
```

MIT licensed. Built by Aditya Kulkarni.
