# Wings

A workspace for Hermes conversations.

Name and pin the Hermes conversations you return to. Each topic has a URL you can bookmark. You can rename a topic or start with fresh context without losing that URL or the earlier messages Hermes still retains.

Wings is a static browser app with a small Python proxy. Its SQLite registry saves topic names, pins, emoji, bookmarks, and links to sessions. [Stock Hermes](https://github.com/NousResearch/hermes-agent) signs you in, runs the model, and stores the sessions, transcripts, and media. Wings is for one Hermes operator and doesn't need a second account, model key, or chat store.

| Desktop | Phone |
| --- | --- |
| ![Wings on desktop with a list of topics beside the Weekend garden conversation](docs/screenshots/wings-desktop.png) | ![Wings on a phone with the Weekend garden conversation above the message composer](docs/screenshots/wings-phone.png) |

[Run locally](#run-locally) · [Use Tailscale](#private-access-over-tailscale) · [Use Wings](#controls-and-limits) · [Run browser checks](#rendered-ui-regression)

## Run locally

On Linux, you'll need Git, [uv](https://docs.astral.sh/uv/getting-started/installation/), a current browser, and access to a model Hermes can use. These steps use Hermes `v0.23.4` and ports 8500 and 8501. Node.js is only needed for browser tests.

### 1. Get Wings and Hermes

Use a new directory and a dedicated Hermes profile. Leave any existing Hermes gateway alone.

```sh
export WINGS_ROOT="$HOME/wings-workspace"
mkdir -m 700 "$WINGS_ROOT" &&
git clone --depth 1 https://github.com/briankeefe/channels.git "$WINGS_ROOT/wings" &&
git clone --branch v0.23.4 --depth 1 https://github.com/NousResearch/hermes-agent.git "$WINGS_ROOT/hermes-agent" &&
uv sync --project "$WINGS_ROOT/hermes-agent" --locked --extra web --extra sms
```

The `sms` extra installs `aiohttp` for the proxy. Using the stock Python environment also gives Wings the Hermes code it needs for model thinking settings.

### 2. Set up a dedicated Hermes profile and sign-in

Choose a password at the prompt. You'll use it to sign in as `owner`. Keep the resulting config private: it contains the password hash and a signing secret.

```sh
export HERMES_HOME="$WINGS_ROOT/profile"
export HERMES_DASHBOARD_FILES_ROOT="$HERMES_HOME/cache/generated"
export WINGS_ORIGIN="http://wings.localhost:8500"
install -d -m 700 "$HERMES_HOME" "$HERMES_DASHBOARD_FILES_ROOT" "$WINGS_ROOT/state"
cd "$WINGS_ROOT/hermes-agent"
.venv/bin/python -B - <<'PY'
from getpass import getpass
import json
import os
from pathlib import Path
import secrets

from plugins.dashboard_auth.basic import hash_password

password = getpass("Choose a Wings owner password: ")
if not password.strip() or password != getpass("Repeat the password: "):
    raise SystemExit("Enter a non-empty password twice.")

config = {
    "gateway": {"multiplex_profiles": False},
    "webapp": {
        "enabled": True,
        "host": "127.0.0.1",
        "port": 8501,
        "public_url": os.environ["WINGS_ORIGIN"],
    },
    "dashboard": {
        "basic_auth": {
            "username": "owner",
            "password_hash": hash_password(password),
            "secret": secrets.token_hex(32),
        },
    },
}
with (Path(os.environ["HERMES_HOME"]) / "config.yaml").open("x") as f:
    json.dump(config, f, indent=2)  # JSON is valid YAML.
PY
```

Modern browsers resolve `wings.localhost` to loopback. Keep that name: this Hermes release doesn't turn on interactive sign-in when both the bind and the public URL use bare `localhost` or `127.0.0.1`. Use the Hermes sign-in form, not its token-only or private-launch mode. Restrict writes to the generated-files directory to the Hermes operator and trusted processes.

### 3. Choose a model and start Hermes

Use the Hermes picker to select a provider and model for this profile. See the [Hermes provider guide](https://hermes-agent.nousresearch.com/docs/integrations/providers) for keys and OAuth setup. The Wings password only signs you into the browser.

```sh
.venv/bin/python -B -m hermes_cli.main model
.venv/bin/python -B -m hermes_cli.main gateway run --no-supervise
```

Leave Hermes running on `127.0.0.1:8501`. You'll open Wings on port 8500.

### 4. Start Wings and send a message

In a second terminal:

```sh
WINGS_ROOT="$HOME/wings-workspace"
cd "$WINGS_ROOT/wings"
"$WINGS_ROOT/hermes-agent/.venv/bin/python" -IB proxy.py \
  --port 8500 --upstream-port 8501 \
  --profile-home "$WINGS_ROOT/profile" \
  --topic-state "$WINGS_ROOT/state/links.sqlite" \
  --public-origin http://wings.localhost:8500
```

Open [http://wings.localhost:8500/](http://wings.localhost:8500/). Sign in on Hermes's `/login` page, choose **New topic**, and send a message. Reload the topic: its URL and conversation should be unchanged. Stop either foreground process with Ctrl+C and use the same paths when you restart it.

- `403`: Check the address against `--public-origin`. Wings checks the exact `Host` and requires a matching `Origin` on POSTs and WebSocket upgrades.
- `502`: Check that Hermes is running on `127.0.0.1:8501`.
- No sign-in form: Check `webapp.public_url` and `dashboard.basic_auth` in the Hermes profile.
- Sign-in works but the turn fails: Check the model and its credentials or endpoint in Hermes.

## Private access over Tailscale

[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) lets you open Wings from other devices on your tailnet. Serve sends HTTPS traffic to Wings at `127.0.0.1:8500`; Wings talks to Hermes at `127.0.0.1:8501`. Keep both listeners on loopback and keep Hermes sign-in enabled. Limit access in your tailnet policy. Don't use Funnel or forward either port from your router.

1. Join the host and your client devices to the tailnet. Enable MagicDNS and [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) if required. The certified device name can appear in public Certificate Transparency logs even though access stays private.
2. On the host, start Serve at `/`. Check that this HTTPS port is free if the node already runs Serve. This example runs in the foreground; see the [Serve CLI reference](https://tailscale.com/docs/reference/tailscale-cli/serve) for persistent `--bg` mode.

   ```sh
   tailscale serve --https=443 http://127.0.0.1:8500
   ```

3. Copy the HTTPS URL Serve prints, for example `https://device-name.tailnet-name.ts.net`. In `$WINGS_ROOT/profile/config.yaml`, replace `webapp.public_url` with that URL and restart Hermes. Restart Wings with the same URL as `--public-origin` in its start command. Use the scheme and hostname exactly as printed, without a path or trailing slash. Omit `:443` for default HTTPS; keep the port if you explicitly use a non-default one. Leave `webapp.host`, both HTTP ports, the profile path, and the registry path unchanged.
4. On a permitted tailnet device, open that HTTPS URL. Check that you see the Hermes login, then open a topic and send a message to confirm the WebSocket works. After the switch, the old loopback URL no longer matches the Wings origin. Each origin has its own browser sign-in cookies, appearance settings, and drafts.

Browsers treat `http://wings.localhost` as a secure context on the host. Plain HTTP on a tailnet hostname or IP doesn't get that exception, even over Tailscale's encrypted network. Use tailnet HTTPS for browser install and service worker features such as [Web Push](#web-push); availability depends on the browser and device. On iPhone or iPad, use Safari's **Add to Home Screen** and launch from that icon for push.

The loopback steps were tested with a fresh Hermes profile, an empty Wings registry, and a local test model. The Serve steps were checked against Tailscale's documentation, not run on a tailnet.

## Controls and limits

### Topics and context

Pinned topics sort first. Everything else sorts by recent activity. Names, pins, emoji, and bookmarks follow you to other signed-in devices. Drafts and appearance stay in the browser where you saved them.

Open **Topic actions → Topic settings** to change a name, add instructions, or set an emoji such as 🌱. Leaving a field saves it. Wings includes your instructions as plain text in each subsequent message to Hermes, including in history. Clear the field to stop including them. Wings doesn't send the placeholder.

With the emoji field focused, open the [Mac Character Viewer](https://support.apple.com/en-us/102650) with **Ctrl+Cmd+Space** (or **Fn+E**) or the [Windows emoji panel](https://support.microsoft.com/en-us/windows/hardware/input-devices/windows-keyboard-tips-and-tricks) with **Win+.**. On Linux, the picker depends on your desktop, input method, and browser; for example, [KDE's picker](https://linux.kde.org/docs/char-input/) copies your choice so you can paste it into the field. To replace an existing emoji, select it first.

You can name and pin a topic before Hermes has a session for it. The first send creates a local GUI session. **Start fresh** keeps the bookmark and puts a **Fresh context** separator in the timeline. In an unused topic it replaces only the empty-context token. In a used topic it links a new empty session and leaves the old transcript in view. Topic instructions carry over; old turns don't go to the new session. The Hermes profile, memory, skills, tools, and filesystem are still shared.

Wings reads transcript pages and verified media receipts for each linked session. Removing a transcript or file in Hermes also removes it from Wings. Hermes retention, compression, and transcript projection limits still apply. Search, Files, and Jump work within the open topic. Wings doesn't adopt legacy or messaging histories. There is no all-topic search, Runs queue, delete/restore, or approval prompt.

On desktop, find **Keyboard help** in **App settings**. Tab and Shift+Tab move between controls. On a focused Topic row, Up/Down moves focus, Home/End jumps to the first/last row, and Enter opens it. In the composer, Shift+Enter adds a new line.

From a focused message field, press Escape, choose a Topic with the arrow keys, then press Enter to keep typing in that topic. Escape from a Topic row returns to the original draft without switching.

### Sending and reconnecting

Three dots above the composer mean a reply is in progress. Use **Topic actions → Stop** to interrupt it. Press **Steer** (the bent arrow) or Enter to offer text guidance without stopping Hermes. Steering doesn't accept attachments. If the reply finishes before Hermes uses the guidance, Hermes may run it as a follow-up. Wings keeps the draft if Hermes refuses the request or Wings can't confirm it.

If the connection drops, Wings leaves loaded topics, history, and drafts in view. It retries with capped backoff and refreshes history before enabling Send again. Reconnect doesn't replay messages or steering. Review a stale draft before sending it to a fresh context.

### Model settings

Set the default model family and thinking level in **App settings**. In **Topic actions → Topic settings**, choose **App default** to inherit both, or pick a family for that topic. Overrides survive **Start fresh**. Changes save automatically, with a toast on exit. Existing Codex and Claude selections keep their settings. If a selection becomes unavailable, Wings keeps the draft and asks you to revisit settings.

The model family list opens over nearby controls without moving them. Use the arrow keys to move through the choices and Escape to close the list and return focus to its trigger. On desktop, the provider check also leaves the settings below the picker in place.

Wings queries stock `model.options` with `explicit_only: true`. It shows families from authenticated native provider rows and picks the first matching model Hermes doesn't mark unavailable. Hermes can return a cached or curated catalog, so a listed model can still fail because of account access, quota, or network errors.

Wings sends `prompt.submit.model_override` for the turn without changing the profile default. Codex and Claude thinking levels need the matching stock Python environment. Google AI Studio (Gemini), DeepSeek, and xAI API (Grok) use the thinking policy already in Hermes. Stock inventory doesn't provide reliable model-specific levels for those routes.

xAI OAuth and Vertex AI have separate stock authentication and routing and aren't exposed by this picker. Direct OpenAI API is separate from Codex even when family names overlap. Aggregators and custom endpoints have no standard family mapping. You can still set a stock provider as the profile default in Hermes.

### Messages and attachments

Replies render Markdown, including headings, lists, tables, and code blocks. Raw HTML stays text. Images embedded in Markdown don't load; verified Wings attachments appear inline. Links use the current palette, open in a new tab, wrap on narrow screens, and show a keyboard focus ring. Use the **Underline message links** switch under **App settings → Message links** to keep them underlined in this browser. The switch starts off.

Use **Attach files** on phone or desktop to select up to three files. PNG, JPEG, GIF, and WebP use the vision path (5 MiB each). Other files, including videos, use Hermes file attachments (16 MiB each). Hermes tools can access the uploaded video, but Wings doesn't send its frames to the model. You can preview selected images, remove files, and send with or without text. A failed upload leaves the draft intact.

For a PNG generated or exported by Hermes, ask it to copy the real file directly into `$HERMES_HOME/cache/generated/files` and put `MEDIA:/absolute/path/to/cache/generated/files/name.png` on its own line in the final reply. Wings shows the original PNG inline and in **Files**. A path mention, a claim that a file was attached, or a `MEDIA:` line pointing to a scratch file does not deliver it. `::preview{file="…"}` is a Hermes Desktop HTML widget directive, not a Wings attachment; Wings leaves it as text.

### Appearance and install

Electric blue is the default. In **App settings → Appearance**, choose a fixed theme or turn on **Use system setting** for separate light and dark palettes. System mode starts with Mist and Electric blue. Turning it off restores your fixed theme. Changes apply immediately in this browser.

A topic's emoji appears in its list row and chat header. Turn on **Monochrome topic emoji** to display emoji in two neutral shades that fit the current palette. The rocket beside the switch previews the style. This changes how the browser draws emoji without changing the saved topic.

Wings was previously named Channels. Existing bookmarks, settings, and installs keep the same identity. Browsers and launchers can show the old name until they refresh the app metadata. The Compact Stack wing appears in the header, on fresh tabs, and in new installs. The header mark follows your palette.

Reload the tab if its favicon is stale. For an installed copy, reopen Wings and accept **Review app update** if Chrome offers it. The browser or launcher decides when to refresh the installed icon; reloading the tab doesn't update a pinned shortcut. If the old icon persists, remove the shortcut and add Wings again (in Safari, **Share → Add to Home Screen**). Keep site data when reinstalling, and check that device notifications are still enabled.

### Scheduled results

Hermes jobs configured with `deliver: origin` from a local chat write results to that session without running another model turn to add them to the transcript. Wings shows them as **Scheduled result**. **Start fresh** leaves old results visible and doesn't retarget jobs. Telegram-origin jobs keep their existing destination.

The topic list counts unread replies and scheduled results even when Wings is closed. It shows a number up to 9, then a dot. Opening a topic in the foreground clears its count after the latest unread message loads. Read state is shared across signed-in devices.

Use **App settings → View scheduled jobs** to see this profile's jobs, schedules, next runs in your device's time zone, and destinations. Wings can't edit a job or show its prompt, script, or run history.

#### Web Push

With server-side Web Push enabled, use **App settings → Notifications** to choose **Scheduled results**, **New replies**, or both. Each switch is per device; existing preferences carry over. You won't get alerts for your own messages. The alert says "New message" or "New scheduled result" and opens its topic. A scheduled alert also jumps to the result if it's still available. To stop alerts, turn both switches off or block notifications on that device.

On supported browsers, alerts can arrive when the Wings tab is closed. iOS/iPadOS 16.4+ requires opening Wings from the Home Screen. The browser and OS decide when to deliver, including after the browser quits or when the device is offline, in Focus, or in battery-saving mode. Web Push doesn't change Hermes scheduling or Telegram delivery.

Where notification buttons are supported, **Mark as read** clears the unread count only if the alert still matches the topic's latest unread event. Dismissing an alert doesn't clear the count. If the button isn't available, or you're offline or signed out, open the topic when you're back online and signed in.

On iOS and iPadOS, enable Badges in system notification settings to see the total unread count on the Home Screen icon. It includes replies and scheduled results regardless of which switches are on. The icon updates when you open Wings and on push if the device can reach Wings and you're signed in. Reads on other devices may not show until the next refresh.

To enable server-side push, run the private Matrix publisher with the current `matrix_projection.py`. Install `pywebpush==2.2.0` in the proxy Python environment, and start Wings with `--push-config /private/push.json` alongside `--matrix-index`. The JSON file contains `private_key` (a persistent URL-safe unpadded P-256 private scalar) and `subject` (your contact as a `mailto:` URI). Keep the file private and back up the key; changing it requires devices to subscribe again.

The sender uses the publisher's metadata-only activity projection, checks exact Wings bindings, and contacts only allowlisted browser push providers. It skips activity from before opt-in, and events expire after 15 minutes. The publisher and sender poll independently, so an alert can lag the timeline or be missed after an outage or heavy profile activity.

Run `python -m unittest test_channels_push` in the proxy environment and `node --test push-worker.test.mjs` for unread state, delivery, and worker behavior. Check notification buttons and Home Screen badges on physical Android and iOS devices.

## Operating a workspace

### Backups and upgrades

Keep `links.sqlite` and its private state directory paired with exactly one stock Hermes profile and Webapp. Back them up together. The registry includes the image signing key alongside topic metadata and session links. Replacing a used registry with an empty file loses the bookmarks and bindings.

The registry upgrade preserves Matrix topics, app-created topics, and roots explicitly rotated through the registry. Those topics keep their bookmarks and session bindings. Stock sessions that only appeared in the old picker are neither adopted nor deleted. An older single-session UI can't reconstruct linked topics; rolling back code alone won't show new topics or metadata changes. No historical Channels chat-store import is needed. The Node release (`298cc02`) and its rollout instructions describe a different architecture.

### Deploy verified `main` to private Poseidon

After merging, pull `main` in a clean checkout and run the acceptance checks for the exact candidate, including any other changes that came in with the pull. From the repository root, use a local Python environment with `aiohttp` and `pywebpush==2.2.0`, Node.js, and noninteractive SSH and sudo access to `poseidon`:

```sh
python3 -B deploy_poseidon.py <verified-main-sha>
```

Pass the full 40-character SHA, not a branch name, tag, or PR head. The command fetches GitHub `main`, checks first-parent membership, and runs the Python and Node regression checks from the exact Git archive. It refuses downgrades, unexpected live mounts/configuration, and live files that differ from their labeled Git release. A squash-merged live release is eligible only if its identical Git tree appears in the candidate’s first-parent history. Reconcile live-only changes in `main` before proceeding; do not bypass these checks.

Under Poseidon’s `.release.lock`, the command verifies the staged bytes, saves the current systemd drop-in and a checked SQLite online backup in a private `ROLLBACK_DIR`, then changes only the read-only `/app` mount. It verifies the running release, unchanged Docker runtime and private Tailscale route, signed-out auth and denied filesystem access, and exact bytes at canonical HTTPS asset URLs. Success reports `LIVE_SHA`. A failed activation or health check restores and verifies the preceding app release, reports its SHA, and exits nonzero.

This is an app-only rollout. Do not use it for a release that requires changing the host unit, Hermes, routing, push credentials, or a registry migration that the preceding app cannot read. Rollback never restores SQLite or discards newer writes. If recovery cannot be verified or the connection is lost, inspect the actual `/app` mount and service before retrying. For manual recovery, take the same rollout lock, restore the saved drop-in from `ROLLBACK_DIR` atomically, reload systemd, restart `channels-tailnet-8451.service`, and verify the previous mount, sign-in gate, and served assets. Keep the SQLite backup for separate, explicit data recovery.

Run `python3 -B -m unittest test_deploy_poseidon` for the disposable release fixtures. They do not contact Poseidon.

### Topics seeded from The Matrix

`--matrix-index /matrix/index.json` enables metadata import from the initiating forum configured in `matrix_projection.py`. An eligible thread must appear in the fixed profile's directory and current shared route, with matching stock origin and default transport. The publisher skips missing, ambiguous, and per-user routes. It publishes the canonical chat ID, thread ID, and label, with no Telegram session IDs or messages.

Wings uses `(chat_id, thread_id)` to identify imported metadata. Each topic receives its own bookmark. Wings strips the `The Matrix / ` prefix from directory names and displays a fallback `topic N` as `Topic N` with a **Suggested name** label. Topic names needn't be unique. Refreshing the source doesn't duplicate topics, overwrite custom names, or remove linked conversations that are no longer eligible.

Each seeded topic has its own native Wings conversation. Wings never sends to Telegram or mounts a Telegram history reader. It exposes no raw directory, database, or imported history over HTTP or WebSocket. Removing the old viewer doesn't delete stored records or stop the publisher.

`python3 -IB matrix_projection.py --dry-run /opt/data` prints counts and approved fallback samples. The private service refreshes metadata every minute. A source outage pauses new imports without hiding existing topics. The old `--history` and `--history-counts` modes are no longer available.

## What crosses the proxy

The proxy serves an allowlist of static assets. The HTML shell contains no session data. Stock login, logout, identity, and ticket routes pass through with the browser's own cookies; the proxy forwards no `Authorization` or `X-Hermes-Session-Token`. It doesn't exchange native tokens, expose launch links, or accept a browser-selected backend or profile.

Each `/api/ws` connection uses a new stock ticket. Hermes authorizes local session, transcript, receipt, and admission operations. The browser can't choose a Telegram chat, thread, or arbitrary Hermes session. Access is scoped to the signed-in Hermes operator.

### Session rotation and media

Stock reset can retain a logical ID but lose its prior display projection and pin. Compression continues the same conversation. Wings uses an idempotent stock request, verifies the new GUI session is empty, then appends its binding in a SQLite transaction. The immutable current binding ID identifies a generation. Admission, interrupt, and rotation check the binding under the same lock.

The proxy uses `/media/{images,videos}/<name>` to construct managed downloads or streams within the stock generated-media tree. It doesn't open local media paths, and it passes video byte ranges through. Wings attaches outputs from the producing turn. A generated image needs a matching successful tool result and a reply `MEDIA:` marker. A successful `video_generate.video` result from the exact turn can supply a video without that marker. These owner-scoped URLs use mutable names, so the original file must remain available.

General reply attachments need a standalone `MEDIA:` line in a completed reply. Exported files must be directly inside `$HERMES_HOME/cache/generated/files`. On text turns, Wings sends that instruction to Hermes through stock model-only prompt text without adding it to the user’s transcript. The proxy verifies the persisted turn and issues a signed URL; stock Hermes still authenticates and validates the file on retrieval. PNGs use the existing inline image viewer, while the URL still serves an attachment-only download. The proxy doesn't expose raw `/api/fs/*` or `/api/files/*` routes.

For image uploads, the proxy checks size, MIME, and magic bytes on same-origin POSTs to `/media/uploads/<submission>/<caption-present>` before forwarding to stock `POST /api/chat/image-upload`. Callers don't supply filenames, paths, or profile selectors. It streams other files from `/media/file-uploads/<submission>` to stock `/api/chat/file-upload`, signs the staging descriptor for the submission, and redeems it with stock `file.attach` after checking the topic's current binding. Hermes authenticates all uploads and stores the staged bytes.

When reading a stock user row, Wings recognizes only its own signed image names, bound to the stock submission ID and content digest. `/media/inputs/…` maps those names into `cache/documents/native-inputs` and reads them through authenticated stock `/api/media`. It verifies the MIME and exact hash before returning the bytes. There is no generic stock upload or media route. Legacy files outside the stock media roots and arbitrary assistant path mentions don't become attachments.

Wings vendors the upstream `markdown-it@15.0.3` browser ES module as `markdown-it.mjs`. See [the MIT license](markdown-it-LICENSE.txt).

## Rendered UI regression

The timeline and composer contract is in [UI-DECISIONS.md](UI-DECISIONS.md). The [browser runner](e2e/run.py) starts a password-protected Hermes instance on loopback with a fresh profile and SQLite registry for each check. It uses synthetic topics and a deterministic local model.

```sh
# Linux, Python 3.11+, Node 22+, npm and uv. Use a separate stock checkout.
git clone --branch v0.23.4 --depth 1 https://github.com/NousResearch/hermes-agent.git /tmp/channels-e2e-hermes
uv sync --project /tmp/channels-e2e-hermes --locked --extra web --extra sms  # sms supplies the proxy's aiohttp dependency

export PLAYWRIGHT_BROWSERS_PATH="${XDG_CACHE_HOME:-$HOME/.cache}/channels-e2e-playwright"
npm --prefix e2e ci
npm --prefix e2e exec -- playwright install --only-shell chromium
python3 -B e2e/run.py /tmp/channels-e2e-hermes --artifacts "$(mktemp -d)/receipts"
```

Use the stock revision pinned in `e2e/run.py`. If Chromium can't start because of missing system libraries, install the ones reported by Playwright. Use `--suite model-families` (or another suite below) and `--device phone|desktop` to limit the run.

- [Timeline and composer](e2e/native-timeline.browser.mjs): native transcript paging, accessible speaker roles, reply progress and Stop, literal user text and assistant Markdown, retained history across Start fresh and reload, and search jumping back to an earlier turn.
- [Reply attachments](e2e/reply-attachments.browser.mjs): exported PNG delivery through an authenticated stock receipt, full-resolution bytes, preview, reload and Files Jump; scratch paths and Desktop preview directives stay inert.
- [Accepted history](e2e/accepted-history.browser.mjs): withhold events and exact transcript rows, show a same-text decoy with the wrong submission ID, and drop an admission acknowledgment. A separate signed-in socket verifies the unmodified stock terminal receipt and matching transcript row IDs; reconnect and Resume sending must not replay a prompt.
- [Active steering](e2e/active-steering.browser.mjs): steer the same Hermes turn through a tool boundary, verify stale topic and execution refusals and draft preservation, and exercise stock late guidance and dropped acknowledgments without a Wings retry.
- [Topic loading](e2e/topic-loading.browser.mjs): verify viewport-sized static placeholders on slow cold loads, no placeholder flash on fast loads, and retained rows on warm reconnect.
- [Keyboard navigation](e2e/keyboard.browser.mjs): native Tab order and activation, Topic focus movement without opening or clearing unread, and keyboard help and composer controls.
- [Topic emoji](e2e/topic-emoji.browser.mjs): set, change, clear, and reject extra emoji; verify color by default, both monochrome shades in light and dark themes, browser-local persistence, and accessible topic names.
- [Model families](e2e/model-families.browser.mjs): check signed-in family filtering, saved defaults and overrides, and the provider, model and protocol of the actual stock inference requests using loopback endpoints.
- [Appearance](e2e/appearance.browser.mjs): fixed and system palettes, browser persistence, theme colors, and the system appearance switch.

On Linux x86-64, if Playwright downloads Chromium but stalls extracting it, unpack the same pinned [Chrome Headless Shell archive](https://cdn.playwright.dev/builds/cft/147.0.7727.15/linux64/chrome-headless-shell-linux64.zip) with `unzip -o <archive> -d "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1217"` and run the Python command above.

Run `node reconnect.browser.cjs` against an isolated, password-gated instance with working local inference. Set `CHANNELS_ORIGIN`, `CHANNELS_USER`, and `CHANNELS_PASSWORD_FILE`; optionally set `PLAYWRIGHT_MODULE`, `CHROMIUM`, and `CHANNELS_SCREENSHOTS`. The test creates synthetic topics and verifies both cold-start and in-conversation recovery on phone and desktop.

If you have the separate paperclip fixture (`../proof/paperclip_measure.py`, not included in this checkout), run `../proof/paperclip_measure.py . phone` and `../proof/paperclip_measure.py . desktop` for image or attachment-control changes. Use the same stock Python environment and a clean profile. The fixture checks the painted icon bounds and keyboard target, model image parts, stock tool output, exact inline bytes before and after reload, and draft recovery after a refused upload.

