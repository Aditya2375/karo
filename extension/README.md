# Karo — the extension

Three lines, if that is all you read: load the folder unpacked at chrome://extensions, press
Ctrl+Shift+Space, hold Space to talk and tap Space for hands-free. Everything happens in the tab
you already have open.

**bolo, ho jayega.** A small mark in the corner of the page you already have open.
Press Ctrl+Shift+Space, hold Space, speak, let go. It happens in that tab: your
tabs, your logins, your scroll position. Never a second window.

Built for the Scaler x Wispr Flow "India Runs on Voice" finale, 13 December 2026.

## Load it (the exact steps)

1. Unzip `karo-extension.zip`. You get a folder called `karo-extension`.
2. Open `chrome://extensions` in Chrome.
3. Turn **Developer mode** on (top right).
4. Click **Load unpacked** and pick the `karo-extension` folder (the one with
   `manifest.json` in it, not its parent).
5. Open any page. The mark appears in the bottom-right corner with a green dot
   when the local engine is connected.

The engine has to be running for a task to run: `npm start` in the repo root
(`src/`, which serves `ws://127.0.0.1:8787/ws`). The mark still appears without
it; the panel says the engine is not connected and stays usable.

## Use it

| Gesture | What happens |
|---|---|
| `Ctrl+Shift+Space` | arms the panel. Nothing is recorded yet. |
| hold `Space`, speak, release | one sentence, sent the moment you let go |
| tap `Space` (under ~300 ms) | hands-free: the mic stays open, each sentence runs as you say it, and it keeps listening. Tap again to stop. |
| hold the mark | the same as holding Space, with the mouse |
| `Escape` | always gets out: cancels a task, closes the card, closes the strip |

While it works, a thin strip above the mark shows one line per step. A line
turns into a tick **only when the page itself confirms it** — the field read
back the digits, the address changed, the answer arrived. Nothing ticks on the
strength of a command having been sent.

Anything irreversible stops at a card over the page: what will happen, the
amount if money moves, and one yes/no. Nothing proceeds without the click. In
hands-free the gate still stops every one of those, so a stray phrase cannot
commit anything.

## What works, and what does not

**Works, and was run end to end in a real Chrome window:**
- Load unpacked, the mark on every page, the shortcut, push-to-talk, hands-free,
  the typed line, Escape.
- Attaching to the active tab with `chrome.debugger` (CDP) and acting in it:
  navigate, find an element, type into it and read it back, click it with real
  mouse events, read the whole page, evaluate an expression, wait for text or
  for a condition, an accessibility snapshot, scroll.
- A real task on a real site: PNR status on confirmtkt.com, on a tab that was
  already open, with the gate before anything ran and the answer read back out
  of the page. See `recording/karo-extension.mp4` (32 s, 1440x900).
- The strip surviving the site's own navigation mid-task.

**Does not work, or was not proven here:**
- **Voice was not proven.** This machine has no microphone, so the recording
  types the sentence after the hold attempt shows "Kuch nahi aaya". The speech
  path is wired to Chrome's own speech engine and its transcript feeds the same
  `task.submit`, but nobody has spoken into it. Treat voice as unproven until
  someone with a mic tries it.
- **The engine is not driving it yet.** `src/` has no tab target, so the run in
  the recording is driven by `extension/bridge/server.mjs`, a 190-line test rig
  that speaks the same socket and the same frames and applies the same
  verify-from-the-page rule. What the engine needs to take over is written up in
  `NEEDS.md`: it is a page-shaped adapter over `step.exec`/`step.result` and a
  `target` on `task.submit`. Until that lands, the honest description is "the
  extension drives his tab; the engine does not yet".
- One task, not a task library. On a site with no adapter it reads and does not
  act. There is no general mode in the extension.
- No page-zoom or high-DPI handling was tested; the overlay is sized in CSS px.
- Chrome shows "Karo started debugging this browser" while a task runs. That is
  Chrome's own notice for `chrome.debugger`; it goes when the task ends.

## Permissions, and why each one is there

| Permission | Why |
|---|---|
| `debugger` | the only way to act on a tab the person already has open without a native messaging host. It is what runs the click, the typing and the read-back through the DevTools Protocol. |
| `tabs` | to name the tab in `task.submit` (`tabId`, url, title), to know which tab is active when the shortcut fires, and to keep the strip on the right tab. |
| `storage` | one setting: the engine's WebSocket address. Nothing else is stored, ever. |
| host access (`http/https`, via the content script) | the mark has to be on the page before the person speaks, and the strip and the card have to be drawn there. Without it there is nothing to click and nowhere to show the gate. |
| `commands` (not a permission) | `Ctrl+Shift+Space`, registered as a Chrome command so it works from any tab. |

`activeTab` and `scripting` are deliberately **not** requested: the mark needs to
be present before the person acts, and the overlay is injected by the content
script, so neither is needed.

## Nothing about credentials

It never reads, stores, or sends a password, an OTP, a card number or a cookie.
It acts inside the session that already exists. It will not type into a field
that looks like a password, an OTP or a card, anywhere, ever.

## When it stops

Two cases only:
1. **Before it commits.** Money, sending, deleting, anything not undoable gets
   the card and one click.
2. **When the page does not contain the answer.** Then it says so instead of
   guessing.

On a site with no adapter it reads and does not act; that is the read-only rule
and it is silent, not a prompt. The refusal appears only if a step actually
tries to commit.

## Speed, measured

From release of Space to the first tick on the strip: **~320 ms**. To the gate
card: **~330 ms**. From the yes click to the finished result on a live site:
**~2.0 s**, most of it the site's own page load. The strip ticks each step the
moment its result comes back; the overlay never waits on the network to draw,
and there is no animation between a result and its line.

## Layout

```
manifest.json      MV3, three permissions
background.js      the socket, the CDP executor, the read-only guard
content/overlay.js the mark, the strip, the card, the microphone
icons/             the mark's icon
bridge/server.mjs  test rig that stands in for the engine (not shipped in the zip)
PROTOCOL.md        the frames, exactly
NEEDS.md           what src/ must add to drive the tab itself
recording/         the 32-second run
```
