# Security

The Runner executes Claude Code on your Mac, so its trust boundaries matter:

- Only the authors listed in `allowedAuthors` (GitHub) or the paired account (Studio) can trigger work.
- Claude Code works in a clone managed by the Runner, never in your own working copy.
- Claude Code runs with an allowlist of tools and without your personal settings or hooks: its file tools
  (Read, Edit, Write, Glob, Grep) are limited to that clone, the rest of your Mac is closed to it; no free
  shell (a few read-only git commands only) and no web access. The Runner builds and tests, not Claude Code.
- Studio drives the work: it writes each task's instructions and may provide tools for that task only
  (written outside the repository, plugged in for the run, then deleted). Trusting the Runner means trusting
  the Studio account it is paired with.
- The local API listens on `127.0.0.1` only; the Runner opens no inbound port.
- The Studio session (`~/.aitasker/studio-session.json`) is readable by your user only.

To report a vulnerability, please use GitHub's
[private vulnerability reporting](https://github.com/One-Week-Apps/runner/security/advisories/new)
rather than a public issue.
