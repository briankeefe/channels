# Channels contributors and agents

Use the exact `openai-codex/gpt-6.2-sol` pin for Channels OMP writing tasks. This is the OMP writer, not the model Hermes uses to reply in Channels.

Before changing the timeline or composer, read [UI-DECISIONS.md](UI-DECISIONS.md). Preserve that contract unless the owner explicitly changes a decision. Run [the rendered timeline and composer regression](README.md#rendered-ui-regression) on phone and desktop for changes to either surface.

For every UI change, capture and save screenshots of the changed states from the running app on phone and desktop after the final edit. Open and visually review the screenshots before deploying or handing off. Provide the saved screenshot paths in the handoff; browser assertions alone do not satisfy this requirement.
