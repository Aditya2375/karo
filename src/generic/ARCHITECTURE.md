# Generic mode: how it works, and what it does not do

An experimental entry next to the three hand-built tasks. Any URL, one spoken
instruction, a real Chrome window, and an answer read back from the page. It
never types, submits, pays, books, posts or sends.

This document is the design. The numbers in the last section are measured, not
estimated, and they are reported per site.

## 1. How a page is represented to the planner

Three layers, all of them text, none of them pixels:

1. **The accessibility tree, with a ref on every element that can be acted on.**
   A screen reader's view of the page, flattened to one line per element:
   `[ref=e12] link "Comments"`, `[ref=e31] button "Load more" aria-expanded=false`.
   The ref is what the planner names. It never names coordinates and it never
   has to reproduce an element's text exactly, which is where most grounding
   failures come from: the 2025 failure analysis of web agents puts duplicate
   and ambiguous elements at about 20% of all pipeline errors, and those come
   from compressed HTML where two controls read the same.
2. **The visible text**, first 4000 characters of `innerText`. Text, not
   `textContent`: a caption in a figure, a collapsed menu and a hidden footnote
   holder all carry text a person cannot see, and an answer has to be text that
   is on the page.
3. **The headings**, so the planner can see the shape of the page in six lines.

Pixels are deliberately left out. Set-of-marks screenshot grounding beats the
accessibility tree on dense visual pages, and it costs a vision model, an
image token budget and a coordinate-to-element mapping that breaks the moment
the page reflows. For reading and navigating, the accessibility tree is the
cheaper and more stable signal, and it is what Playwright MCP, Stagehand's
hybrid snapshot and Browser Use's DOM layer all converge on.

## 2. How a step is chosen

One model call per task, temperature 0, 12 second timeout. It gets the
instruction, the URL, the refs, the headings and the visible text, and returns
a plan of at most six steps, each with a post-condition:

```
open   https://example.gov.in/releases      expect urlMatches  example.gov.in
follow [ref=e12] "Press Releases"           expect urlChanged
read   want "the first press release title" expect answerGrounded
```

The vocabulary is six actions, and that is the point: `open`, `follow`,
`expand`, `scroll`, `wait`, `read`. There is no `type`, no `submit`, no `click`
on an arbitrary element, so a plan that would change state on a site cannot be
expressed in the schema at all.

If there is no key, the reply is slow, the JSON is malformed, or the plan uses
anything outside the vocabulary, the deterministic planner runs instead: open
the URL, wait for content, read. That planner is weaker on purpose. It is what
keeps the mode alive on a venue wifi that drops, and the measurement reports
which planner produced the numbers.

## 3. How a step is verified without knowing the site

Every step declares its post-condition, and the condition is checked against
the live page after the action, never against the model's claim:

| condition | read from |
|---|---|
| `urlMatches` / `urlChanged` | `page.url()` |
| `titleMatches` | `document.title` |
| `textPresent` | `body.innerText` |
| `countAtLeast` | `locator(selector).count()` |
| `rolePresent` | the accessibility tree |
| `answerGrounded` | the answer must appear in `body.innerText` |

The answer gets one more check that grounding alone cannot give: **relevance**.
A page's own name is on the page, so it passes containment and is still not an
answer. The mode rejects an answer that is just the page title, requires a digit
when the question asked for a price, a count or a date, and requires a
status-shaped string when the question asked for a status. When it cannot tell,
the step fails.

## 4. What happens when verification fails

Three attempts per step, and the attempts differ: the ref is re-resolved against
the live page (the DOM may have re-rendered), and a link that cannot be clicked
because something covers it is followed by its own `href`, which is the same
read-only act. After three failures the run stops.

Stopping means one sentence and no claim: the step is marked failed with the
evidence it saw, and the error event says which step did not verify and that
nothing was reported because of it. A partial answer is never spoken.

There is also a hard ceiling, 18 seconds by default, on the whole run. A page
that hangs produces one sentence and a stop, not a spinner.

## 5. How it refuses an action that changes state

Three layers, because one is not enough:

1. **The instruction.** A verb check for money, commitments, accounts,
   publishing and destruction, with a strip list for phrasings that only look
   like them ("order status", "cancellation policy"). A hit is a refusal before
   the page is touched.
2. **The plan.** Every step must be one of the six read-only actions.
3. **The element.** Immediately before any click, the element is inspected:
   inside a `<form>`, an `input`/`select`/`textarea`, a `type=submit` button, a
   non-http `href`, a download, or a control that is not a plain link or an
   `aria-expanded=false` disclosure. Any of those is a refusal at that moment,
   whatever the plan said. A model cannot talk its way past this and neither
   can a page whose markup changed under us.

The refusal is spoken in one sentence with the reason, and the recovery line
points at the three hand-built tasks. Rehearsing the refusal is the point: it is
what makes the read-only claim credible.

## 6. How it recovers from a wrong turn

It does not re-plan. This is the honest gap. If a step verifies but leads
somewhere useless, the mode reads the wrong page well and answers from it, and
the relevance check is the only thing standing between that and a confident
wrong answer.

Re-planning on a fresh snapshot is the next change, and it is a change to the
loop rather than the schema: after a failed step, take a new snapshot and ask
for a single corrective step instead of retrying the same one. Until that
exists, the mode is honest about failing rather than clever about recovering.

## 7. What this does better than Browser Use or Stagehand

Nothing on breadth. Both of them ground better than this on visual, dense,
logged-in pages, both have re-planning loops, and both have been run against
thousands of tasks. If the claim is "general browsing", they win.

Three things this does that they do not, and they are the reason it can be
demonstrated at all:

- **Refusal is a primitive, not a policy prompt.** Six actions, an element
  inspection before every click, and an instruction check. The mode cannot
  express "submit", so it cannot accidentally submit.
- **An answer is grounded and relevance-checked before it is spoken.** Most
  agents report a step as done when the tool returned. This one refuses to
  speak a string that is not on the page, and refuses to call the page's own
  title an answer.
- **A hard time ceiling.** Eight seconds to a visible result, eighteen to a
  stop. A judge never watches a spinner.

The trade is real: fewer things work, and what works, works verifiably.

## 8. Measured

See `MEASURE.md` for the per-site table and the raw runs. Two numbers matter:
the success rate per site, checked against a ground truth computed independently
of this module, and the median time from the instruction to the result.
