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

After verification, commit only the task changes, push the feature branch to `origin`, and use a PR targeting `main`. Never force-push, push unrelated changes, or push or merge directly to `main`. Do not deploy feature branches.

After merging a PR into `main`, the agent that performs the merge must pull `main` with `git pull --ff-only origin main` in a clean main checkout, verify that the pulled commit includes the merge, and deploy that exact verified commit to the owner's private Poseidon tailnet app on port 8451 before handing off. If the pull includes additional changes, verify the combined candidate before deploying. No separate approval is needed for this target. Skip rollout if the owner asks not to deploy or if a safety or verification check blocks it. Other deployment targets still require explicit approval.

Before rollout, identify the live commit, preserve any live changes in the candidate, and establish a rollback path. After rollout, verify live health and confirm the deployed SHA. Report the deployed SHA and live verification, or the blocker. A merged PR or the tip of `main` is not proof of what is live.
