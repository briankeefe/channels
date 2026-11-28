# Contributing to Wings

## Rendered UI regression

Read the [timeline and composer contract](../UI-DECISIONS.md) before changing either surface. The [browser runner](../e2e/run.py) starts a password-protected stock Hermes instance on loopback with a fresh profile and SQLite registry for each check. It uses synthetic topics and a deterministic local model.

From the repository root:

```sh
# Linux, Python 3.11+, Node 22+, npm and uv. Use a separate stock checkout.
git clone --branch v0.23.4 --depth 1 https://github.com/NousResearch/hermes-agent.git /tmp/channels-e2e-hermes
uv sync --project /tmp/channels-e2e-hermes --locked --extra web --extra sms  # sms supplies the proxy's aiohttp dependency

export PLAYWRIGHT_BROWSERS_PATH="${XDG_CACHE_HOME:-$HOME/.cache}/channels-e2e-playwright"
npm --prefix e2e ci
npm --prefix e2e exec -- playwright install --only-shell chromium
python3 -B e2e/run.py /tmp/channels-e2e-hermes --artifacts "$(mktemp -d)/receipts"
```

Use the stock revision pinned in `e2e/run.py`. If Chromium can't start because of missing system libraries, install the ones Playwright reports. Use `--suite native-timeline` (or another name from `e2e/run.py --help`) and `--device phone|desktop` to limit the run.

Use [`--suite reply-attachments`](../e2e/reply-attachments.browser.mjs) to check exported PNG bytes, preview, reload, and Files Jump through an authenticated stock receipt. The suite also checks that scratch paths and Desktop preview directives don't attach files.

Use [`--suite reply-to-message`](../e2e/reply-to-message.browser.mjs) to check the exact quoted prompt at the model after **Start fresh**, plus cancel, failed upload, topic switching, and the no-Steer guard.

On Linux x86-64, if Playwright downloads Chromium but stalls extracting it, unpack the pinned [Chrome Headless Shell archive](https://cdn.playwright.dev/builds/cft/147.0.7727.15/linux64/chrome-headless-shell-linux64.zip) with `unzip -o <archive> -d "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1217"` and rerun the Python command.

Run `node reconnect.browser.cjs` against an isolated, password-gated instance with working local inference. Set `CHANNELS_ORIGIN`, `CHANNELS_USER`, and `CHANNELS_PASSWORD_FILE`. Optional settings are `PLAYWRIGHT_MODULE`, `CHROMIUM`, and `CHANNELS_SCREENSHOTS`. The check creates synthetic topics and verifies cold-start and in-conversation recovery on phone and desktop.

For image or attachment-control changes, the separate paperclip fixture (not included here) can check the painted icon and keyboard target, model image parts, stock tool output, inline bytes before and after reload, and draft recovery after a refused upload. Use the same stock Python environment and a clean profile. Run `../proof/paperclip_measure.py . phone` and `../proof/paperclip_measure.py . desktop`.
