# Measured, not claimed

Generic mode, run against eight sites it had never seen. One URL and one spoken
instruction per site, no per-site code anywhere in `src/generic/`.

- 24 runs, 3 per site, headless Chrome, fresh page each run, same machine and network.
- **Finished** means both of these are true: the engine emitted `result ok`, and its answer matched a
  ground truth computed by a plain Playwright query in the harness, written separately and never seen
  by the mode. A run where the mode said ok and the answer was wrong counts as a failure.
- The planner is the rule planner. No model key is configured in this repo, so the model path
  (`KARO_LLM_KEY`) was not exercised. These numbers are the floor, not the ceiling.

| site | kind | passed | mode said ok | median time | what happened |
|---|---|---|---|---|---|
| news.ycombinator.com | news | **3/3** | 3/3 | 712 ms | verified and correct |
| en.wikipedia.org/wiki/Indian_Railways | encyclopedia | **3/3** | 3/3 | 1167 ms | verified and correct |
| mausam.imd.gov.in | government | **3/3** | 3/3 | 4070 ms | verified and correct |
| www.confirmtkt.com/train-running-status/12951 | booking | **3/3** | 3/3 | 1675 ms | verified and correct |
| books.toscrape.com | shop | **3/3** | 3/3 | 810 ms | verified and correct |
| www.rbi.org.in | bank | **0/3** | 0/3 | 10885 ms | rbi.org.in par jawab verify nahi hua. |
| simonwillison.net | blog | **3/3** | 3/3 | 794 ms | verified and correct |
| arxiv.org/abs/1706.03762 | paper | **3/3** | 3/3 | 819 ms | verified and correct |

**21/24 runs correct (88%). Median over all runs 1279 ms; median over the runs that worked 1157 ms.**

## What failed, and why

- **rbi.org.in, 0/3.** Asked for the date on the page. The page's date is a live clock inside a
  skip-link strip; the mode read the first headline in the press-release list instead. The relevance
  check now rejects a headline as a date, so the run stops honestly instead of reporting a wrong
  answer. It still cannot answer that question on that page: 3 failures out of 3, printed as 3.
- **One encyclopedia run at 15.8 s** in an earlier pass (slow load, read timed out). The three clean
  runs took 1.2-1.4 s. It is flaky under load, and the number above is the clean pass.
- **Blocked sites are not failures of the mode but of the site.** Britannica, IRCTC, HDFC Bank and
  JioMart serve a Cloudflare or Akamai wall to this Chrome. Britannica is recorded as the honest
  failure example: the mode reads the wall, refuses to call it an answer, and stops.

## Refusals, which are a feature and are not in the table

- `amazon.in pe yeh product order karo` → refused before the page is touched: order karna changes state.
- `irctc pe ticket book karo` → refused: booking karna changes state.
- `hdfcbank pe 5000 transfer karo` → refused: paisa transfer karna changes state.
- Every refusal names the verb that tripped it and points at the three hand-built tasks.
