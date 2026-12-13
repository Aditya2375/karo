# What the generic mode needs from the rest of the repo

Everything in this directory is self-contained: `src/generic/` imports only
`../types.js`, `../browser.js` and `playwright-core`, and it adds no dependency.
These are the four hooks it needs in files I do not own. Each is small on
purpose, and each is a patch against the pushed `HEAD` at the time of writing.

## 1. `src/agent.ts` — the registration point (2 lines + 1 branch)

```ts
import { maybeRunGeneric } from "./generic/index.js";
```

Inside `handle()`, after the plan is emitted and before the `unknown` error:

```ts
      if (plan.intent === "unknown") {
        // Experimental: any URL + one instruction, read-only. Returns false when
        // the instruction carries no address, so the three tasks are untouched.
        if (await maybeRunGeneric(await this.page(), text, emit)) return;
        emit({ type: "error", ... });
      }
```

That is the whole registration. `maybeRunGeneric` returns `false` when the
instruction carries no URL, so nothing else changes.

If you would rather route it explicitly, pass a URL in and call `runGeneric`
directly:

```ts
import { runGeneric } from "./generic/index.js";
await runGeneric(await this.page(), text, emit, { url: target.url });
```

## 2. `src/app.ts` — accept the page's target (the URL box)

The page sends `{ type: "task.submit", text, target: { kind: "url", url } }`.
The engine has to hand that URL to the generic mode. Today `attachSocket` only
reads `msg.text`, so this is the one place the new field has to be read:

```ts
      if (msg.type === "task.submit" && msg.text) {
        const url = msg.target?.kind === "url" ? msg.target.url : null;
        if (url) {
          if (await maybeRunGeneric(await agent.page(), msg.text, emit, { url })) return;
        }
        await agent.handle(msg.text, emit);
        return;
      }
```

`runGeneric(page, text, emit, { url })` takes the URL as data. It never reads it
out of the sentence, so a judge can paste anything.

## 3. `src/protocol.ts` — pass `discovered` through

Generic step events carry one extra optional field:

```json
{ "type": "step", "label": "Jawab padh raha hoon", "status": "start", "discovered": true }
```

`discovered: true` means the step was decided while looking at the real page,
after it opened. The open step never carries it (it was known before the page
existed), and the three hand-built adapters must never set it.

In `Protocol`, where a `step` becomes `step.start` / `step.verify`:

```ts
    const discovered = (event as { discovered?: boolean }).discovered;
    this.send({ type: "step.start", id, detail, ...(discovered ? { discovered: true } : {}) });
    this.send({ type: "step.verify", id, ok, evidence, ...(discovered ? { discovered: true } : {}) });
```

That is the only change needed for the "WORKED OUT ON THE PAGE" line.

## 4. The gate, on a read-only run

The generic mode never opens the gate, because it has no action that could reach
an irreversible step. When an instruction needs a submit, it refuses instead:

```
step   warn   Generic mode ne yeh kaam mana kar diya — "order karna" site par kuch badal dega
error         Yeh main nahi karunga. "order karna" site par kuch badal dega …
recovery      Generic mode sirf padhta hai: page kholna, navigate karna, jawab dena.
```

I did not send `gate.open` for this on purpose. A gate that renders a yes button
for an action the engine will refuse is a lie in the interface, and the whole
claim of this mode is that it does not do that.

If you want the gate shape on stage, it needs one flag on the page's gate
renderer, and I will wire it the moment it exists:

```json
{ "type": "gate.open", "gate": { "id": "gate-ro-1", "title": "Yeh ticket book kar dega",
  "amount": { "value": 1240, "currency": "INR" },
  "facts": [{ "label": "Site", "value": "irctc.co.in" },
            { "label": "Generic mode", "value": "yeh submit nahi karta" }],
  "confirmable": false } }
```

`confirmable: false` means: show the facts, show the brake, offer no yes. Say the
word and I will emit it; I am not inventing a field the page does not render.

## 5. What the front end already has that this needs

Nothing else. The page owns the microphone, the transcript, the step log and the
gate; the generic mode owns the browser and the verification. That split is the
same one the three tasks use.
