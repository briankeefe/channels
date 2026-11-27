# Channels contributors and agents

Use the exact `openai-codex/gpt-6.2-sol` pin for Channels OMP writing tasks. This is the OMP writer, not the model Hermes uses to reply in Channels.

## Checkout and runtime

- Before starting work, check the current branch and `git status --short`, then pull the latest `main` with `git pull --ff-only origin main` in a clean main checkout. In T3, Local threads share the project checkout; use a worktree based on `origin/main` for independent work. For dependent work, pull `main` first, then use the branch containing the prerequisite changes. Preserve unrelated changes; never reset or force a pull to resolve divergence.
- Channels is a static browser UI plus a narrow Python proxy (`proxy.py`). Stock Hermes owns sign-in, inference, transcripts, and media. The Channels registry owns topic names, pins, and stable bookmarks; a topic can span multiple Hermes sessions. Keep that boundary: do not modify stock Hermes or add a second chat store to solve a Channels UI problem.
- Start with [Run locally](README.md#run-locally). Use an isolated, sign-in-gated stock Hermes instance and disposable topic state for development and tests. Poseidon’s tailnet app on port 8451 is live: verify its active release before diagnosing a live issue, and do not use its profile for fixtures or change its configuration as part of local development.

## UI changes

Before changing the timeline or composer, read [UI-DECISIONS.md](UI-DECISIONS.md). Preserve that contract unless the owner explicitly changes a decision. Run [the rendered timeline and composer regression](README.md#rendered-ui-regression) on phone and desktop for changes to either surface.

Strong UI preference: autosave ordinary settings by default instead of requiring Save or Apply. Surface failed saves and preserve unsaved input. Keep explicit confirmation for destructive or irreversible actions.

For every UI change, capture and save screenshots of the changed states from the running app on phone and desktop after the final edit. Open and visually review the screenshots before deploying or handing off. Provide the saved screenshot paths in the handoff; browser assertions alone do not satisfy this requirement.

## Handoff

After verification, commit only the task changes, push the release branch to `origin`, then fast-forward pull that same branch with `git pull --ff-only origin <branch>`. Always deploy that exact pulled commit to the owner's private Poseidon tailnet app on port 8451 and verify it live before handing off. If the pull changed the candidate, re-verify it before deploying. No separate rollout approval is needed. Skip only if the owner explicitly asks to keep the work local or not to deploy, or a safety or verification check blocks the rollout. Report the branch, commit SHA, and live verification or blocker.

Use `main` as the normal review target, not a prerequisite for a private Poseidon rollout. Never force-push, push unrelated changes, or push or merge directly to `main`. Before deploying, identify the active release, preserve its live changes in the candidate, and establish rollback to it. Other deployment targets still require explicit approval. The tip of `main` is not proof of what is live.
