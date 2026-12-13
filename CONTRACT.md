# Contract between the engine (`src/`) and the front end (`web/`)

The engine owns the browser, the task library, verification and the confirm gate.
The front end owns everything a person sees. They talk over one WebSocket.

**Endpoint:** `GET /ws` on the same origin as the page. JSON text frames, one object per frame.
The server serves `web/` at `/` when that directory exists, otherwise `public/` (the reference UI).

## Front end to engine

```json
{ "type": "say", "text": "PNR check kar do, 4658384611" }
```
One utterance. While the gate is open, `say` is read as an answer to the gate instead.

```json
{ "type": "confirm", "decision": "yes" }
{ "type": "confirm", "decision": "no" }
```
A click on the gate. `yes` is the only thing that unlocks an irreversible step.

```json
{ "type": "stop" }
```
Abandon the current task. Any open gate resolves to no.

## Engine to front end

All events carry `type`. Render them in arrival order.

```json
{ "type": "heard", "text": "PNR check kar do, 4658384611" }
{ "type": "plan", "plan": { "intent": "pnr", "pnr": "4658384611", "say": "...", "source": "rules" } }
{ "type": "step", "label": "Indian Railways PNR page khol raha hoon", "status": "start", "detail": "https://..." }
```
`status` is one of `start`, `done`, `warn`, `fail`. A `start` with the same label is replaced by its
`done`/`warn`/`fail`. `detail` is optional and may be a URL, a value, or a reason.

```json
{ "type": "speak", "text": "Theek hai, PNR 4658384611 check kar raha hoon." }
```
Speak this aloud (Hinglish) and show it in the transcript.

```json
{ "type": "confirm_request", "summary": "PNR 4 6 5 8 3 8 4 6 1 1 — sahi hai?", "kind": "pnr" }
```
Open the gate. `kind` is `pnr` or `payment`. For `payment` the event also carries `amount` and
`account`. The gate stays open until the front end sends `confirm`, the person speaks a yes/no, or
the engine times out (120s, which counts as no).

```json
{ "type": "result", "ok": true, "summary": "Payment ho gaya. Receipt BES-1A2B3C4D. ₹840 BESCOM ko." }
{ "type": "error", "message": "Bill ₹840 ka hai, aapne ₹900 bola.", "recovery": "Sahi amount bataiye." }
```
Exactly one `result` or `error` closes a task. The gate must close when either arrives.

## Other endpoints

- `GET /api/health` → `{ ok, planner: "rules" | "llm", headless, provider }`
- `GET /api/bill?account=...` → the local mock biller's bill
- `POST /mock/pay` → requires header `x-karo-confirm-token`, minted only by an explicit yes
- `GET /mock/bill.html` → the local mock biller page

## Rules that are not negotiable

1. The front end never decides that something was approved. It only reports a click.
2. The engine never assumes a step worked. Every step has a post-condition checked against the page.
3. `confirm_request` is the only way to reach an irreversible step, and the engine will not send
   one for a task it cannot verify.
