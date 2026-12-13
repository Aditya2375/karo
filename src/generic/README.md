# Generic mode (experimental)

Any URL, one instruction, a real Chrome window, an answer read back from the
page. Read-only: it never types, submits, pays, books, posts or sends.

- **Design:** `ARCHITECTURE.md`
- **Numbers:** `MEASURE.md` (8 sites, 24 runs, checked against an independent ground truth)
- **Integration:** `NEEDS.md` (four small hooks, exact patches)

## Run it

```bash
npx tsx src/generic/cli.ts --url https://news.ycombinator.com --task "top story ka title padho"
npx tsx src/generic/cli.ts --url <any url> --task "<any read-only instruction>" --headless --json
```

## Measure it

```bash
npx tsx src/generic/measure.ts --runs 3            # all eight sites
npx tsx src/generic/measure.ts --runs 3 --sites 0,1,2
```

Writes `artifacts/generic/measure.json`. Each run is checked twice: what the mode
claimed, and what a plain Playwright query in the harness says is true.

## Files

| file | what it is |
|---|---|
| `index.ts` | the entry point: open the page, plan against it, run, report |
| `planner.ts` | one model call, and the rule planner that runs without a key |
| `snapshot.ts` | how a page is represented to the planner |
| `execute.ts` | the step ladder: act, verify, retry, stop |
| `verify.ts` | the post-conditions, all read from the live page |
| `relevance.ts` | is this text an answer, or just words that are on the page |
| `guard.ts` | the read-only boundary, in three layers |
| `extract.ts` | pulling the answer out of the page, deterministically |
| `cli.ts` / `measure.ts` / `rec.ts` | run one, measure eight, record two |
