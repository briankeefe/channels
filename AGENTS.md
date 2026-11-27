# Channels contributors and agents

Use the exact `openai-codex/gpt-6.2-sol` pin for Channels OMP writing tasks. This is the OMP writer, not the model Hermes uses to reply in Channels.

## Checkout and runtime

- In T3, Local threads share the project checkout. Use Worktree mode for parallel edits. Before editing, check the branch and `git status --short`; preserve unrelated changes. Base dependent work on the branch that contains the changes it needs. `origin/github-baseline` is the default branch, not proof of what is live.
- Channels is a static browser UI plus a narrow Python proxy (`proxy.py`). Stock Hermes owns sign-in, inference, transcripts, and media. The Channels registry owns topic names, pins, and stable bookmarks; a topic can span multiple Hermes sessions. Keep that boundary: do not modify stock Hermes or add a second chat store to solve a Channels UI problem.
- Start with [Run locally](README.md#run-locally). Use an isolated, sign-in-gated stock Hermes instance and disposable topic state for development and tests. Poseidon’s tailnet app on port 8451 is live: verify its active release before diagnosing a live issue, and do not use its profile for fixtures or change its configuration as part of local development.

## UI changes

Before changing the timeline or composer, read [UI-DECISIONS.md](UI-DECISIONS.md). Preserve that contract unless the owner explicitly changes a decision. Run [the rendered timeline and composer regression](README.md#rendered-ui-regression) on phone and desktop for changes to either surface.

For every UI change, capture and save screenshots of the changed states from the running app on phone and desktop after the final edit. Open and visually review the screenshots before deploying or handing off. Provide the saved screenshot paths in the handoff; browser assertions alone do not satisfy this requirement.

## Handoff

After verification, commit only the changes for your task and push the task branch to `origin` before handing off, unless the owner asks you to keep the work local. Report the branch, commit SHA, and verification results. If the push fails, say so rather than reporting it as done.

Do not force-push, push unrelated commits, merge to `github-baseline`, or deploy without explicit approval. To make updated agent guidance available to new default-based worktrees, land it on `github-baseline` through the normal review path.
