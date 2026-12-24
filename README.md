# Did your coding agent really do it?

Paste three things: your coding agent's "done" message, the git diff, and the test output. The page checks each claim against the evidence.

| Result | Meaning |
|---|---|
| Contradicted | The diff or test output actively disagrees with the claim |
| No evidence | Nothing you pasted supports it, which is not the same as false |
| Check by hand | A diff cannot settle it, for example "fixed the bug" |
| Backed up | The evidence matches. This does not mean the code is right |

It also lists files the agent changed but never mentioned, and lines such as skipped tests or silenced checkers.

## Choices

- **Fixed rules, no model.** Asking one model to judge another adds a second thing you have to trust.
- **Missing evidence is never called a contradiction.** New files do not show in `git diff` until you run `git add -N .`, so "not in the diff" often has an innocent reason.
- **Runs in the browser.** Diffs are private code. The page has no server, and its content policy blocks outside requests.

## Limits

It reads English messages, matches wording with patterns, and will miss claims phrased in unusual ways. It counts test blocks in the diff, so parametrised tests are undercounted. Go output without `-v` has no pass count.

## Run the tests

```
node --test test.cjs
```

The example on the page is made up.
