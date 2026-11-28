# Wings

A workspace for Hermes conversations

Wings is a static browser UI for stock Hermes. The topic list comes from the Wings registry, not the Hermes session picker. A bookmark identifies the Wings topic, not its current execution session. Hermes authenticates the owner, runs inference and persists all messages and media. The narrow proxy owns only topic metadata and links to stock local bindings. No Telegram client, message sync, Node chat backend, transcript replica or inference credential.

## Run locally

Use a **dedicated, sign-in-gated** stock Webapp, not a private-launch/token-only Webapp. Configure its normal interactive owner sign-in, generated-files root and local inference as appropriate. Point `HERMES_DASHBOARD_FILES_ROOT` on **that instance** at its `$HERMES_HOME/cache/generated`. The Hermes user and writers of that directory must be trusted. Do not reconfigure a shared gateway for this example.

```sh
# Example only: the two ports and profile path belong to your isolated instance.
install -d -m 700 /absolute/path/to/private/channels-state
/opt/hermes/.venv/bin/python -IB proxy.py --port 8500 --upstream-port 8501 \
  --profile-home /absolute/path/to/isolated/hermes \
  --topic-state /absolute/path/to/private/channels-state/links.sqlite
```

Open `http://127.0.0.1:8500/`. Sign in on Hermes's `/login` page. The default Host and Origin must match that URL exactly; `--public-origin` sets a different exact browser origin without changing the proxy bind or upstream address. Stock `webapp.public_url` controls sign-in behind a proxy: a loopback-only configuration by itself is **not** an interactive sign-in gate. For a named origin it should be the browser-facing URL. The proxy does not supply missing credentials or implement an alternative sign-in. Its only runtime dependency outside Python's standard library is `aiohttp` and its dependencies (available in the tested Hermes environment).

## What crosses the proxy

- Public static assets by exact name. The HTML shell contains no session data. Stock sign-in/logout, identity and ticket routes pass through; only the browser's own cookies are forwarded. No `Authorization`, `X-Hermes-Session-Token`, native token exchange, launch link or user-specified upstream.
- A fresh stock ticket per `/api/ws` connection. The proxy checks the exact browser origin. Stock authorizes local session, transcript, receipt and admission operations on that connection. The signed-in **operator** is the trust boundary; this is not a multi-tenant chat service. The browser cannot select a backend, profile, Telegram chat, thread or session.
- Images and videos use `/media/{images,videos}/<name>`. The proxy constructs a stock managed download or stream request within the configured generated-media tree; it does not open the media path locally. Video byte ranges pass through. No raw `/api/fs/*` or `/api/files/*` URL is published.
- The UI attaches outputs from the producing turn, not arbitrary path mentions. Generated images need the matching successful image tool result and reply `MEDIA:` marker. A successful exact-turn `video_generate.video` result can supply a clip even when stock omits the marker. Media URLs are owner-scoped mutable names, **not** per-reply grants or immutable copies: playback needs the original generated file to remain available.

## Chat attachments

Use **Attach files** on phone or desktop to select up to three attachments. PNG, JPEG, GIF and WebP use the existing vision path (5 MiB each); videos and other files use Hermes file attachments (16 MiB each). A video file is available to Hermes tools, not automatically fed to a model as video. Preview images, remove any selection, and send with or without text. Upload failure preserves the draft.

The proxy accepts same-origin image POSTs at `/media/uploads/<submission>/<caption-present>`. It validates size, MIME and magic before translating to stock `POST /api/chat/image-upload`, without caller filenames, paths or profile selectors. Other files stream through `/media/file-uploads/<submission>` to stock `/api/chat/file-upload`. The proxy signs the returned staging descriptor for that submission and redeems it with stock `file.attach` only after checking the current topic fence. Stock authenticates every upload and owns the staged bytes.

On history reads, Wings recognizes stock user-row image references only for its own signed upload names, bound to the stock submission ID and content digest. `/media/inputs/…` maps those names only into `cache/documents/native-inputs` and uses the authenticated stock `/api/media` read, verifying the MIME and exact hash before streaming bytes back. No generic stock upload, media, or filesystem route is published. The proxy stores neither bytes nor messages; keep the existing `links.sqlite`, now including its image signing key, paired with its stock profile. Legacy retained layouts outside the stock media roots are not exposed. The existing exact-turn generated image/video checks and managed endpoints remain separate; assistant path mentions are not attachments.

## Topics seeded from The Matrix

`--matrix-index /matrix/index.json` enables a bounded import for the initiating forum (`-1003793107358`). An eligible thread must appear in the fixed profile's directory and current shared route, with matching stock origin and default transport. The metadata publisher omits missing, ambiguous and per-user routes; it publishes canonical chat/thread and directory label, **never a Telegram session ID or messages**. No raw directory or database HTTP route.

Wings uses `(chat_id, thread_id)` only as a metadata identity, never as a conversation destination. Each Matrix-derived topic gets its own opaque bookmark and owner-editable metadata in `links.sqlite`. A directory name is displayed without the `The Matrix / ` prefix. A generated `topic N` label becomes `Topic N`, explicitly marked **Suggested name**, not presented as a discovered forum title. Distinct topics may have identical names. Rename and pin work before the first message. Refresh cannot overwrite a custom name, duplicate a topic or erase a native conversation because its source is no longer eligible.

Creating or opening a topic does not create an execution session. The first send creates a hidden, empty **local GUI** session through stock Webapp. Start fresh in an unused topic replaces only its empty-context token. In a used topic it adds another stock binding behind the same bookmark; earlier turns remain scrollable. Telegram is never a send destination.

`python3 -IB matrix_projection.py --dry-run /opt/data` prints counts and only approved fallback samples. The private service refreshes its metadata input once a minute. A source outage stops new imports, not access to already-imported topics.

Matrix-derived topics show only the native Wings conversation. The private service does not run or mount the Telegram history reader and serves no imported history over HTTP or WebSocket. The topic metadata publisher stays active. Removing the viewer does not delete stored records.

`matrix_projection.py` publishes metadata only. Its former `--history` and `--history-counts` modes are no longer available.

## Release boundary

Pair a private state directory with exactly one stock Webapp/profile. Back it up with that profile; never replace a used registry with an empty file. Do not roll an old single-session UI over a used registry: it cannot reconstruct linked topics. No import of historical Channels chat stores is required. The previous Node release (`298cc02`) and older rollout handoffs describe a different architecture.

The registry upgrade preserves Matrix topics, topics created in the app, and roots explicitly rotated through it. It keeps their old bookmarks and session bindings. Hermes sessions merely shown by the old picker are not adopted or deleted. Once the new registry has been used, rolling back the code alone will not show its new topics or metadata changes.

### Deploy verified `main` to private Poseidon

After merging, pull `main` in a clean checkout and run the acceptance checks for the exact candidate, including any other changes that came in with the pull. From the repository root, use a local Python environment with `aiohttp` and `pywebpush==2.2.0`, Node.js, and noninteractive SSH and sudo access to `poseidon`:

```sh
python3 -B deploy_poseidon.py <verified-main-sha>
```

Pass the full 40-character SHA, not a branch name, tag, or PR head. The command fetches GitHub `main`, checks first-parent membership, and runs the Python and Node regression checks from the exact Git archive. It refuses downgrades, unexpected live mounts/configuration, and live files that differ from their labeled Git release. A squash-merged live release is eligible only if its identical Git tree appears in the candidate’s first-parent history. Reconcile live-only changes in `main` before proceeding; do not bypass these checks.

Under Poseidon’s `.release.lock`, the command verifies the staged bytes, saves the current systemd drop-in and a checked SQLite online backup in a private `ROLLBACK_DIR`, then changes only the read-only `/app` mount. It verifies the running release, unchanged Docker runtime and private Tailscale route, signed-out auth and denied filesystem access, and exact bytes at canonical HTTPS asset URLs. Success reports `LIVE_SHA`. A failed activation or health check restores and verifies the preceding app release, reports its SHA, and exits nonzero.

This is an app-only rollout. Do not use it for a release that requires changing the host unit, Hermes, routing, push credentials, or a registry migration that the preceding app cannot read. Rollback never restores SQLite or discards newer writes. If recovery cannot be verified or the connection is lost, inspect the actual `/app` mount and service before retrying. For manual recovery, take the same rollout lock, restore the saved drop-in from `ROLLBACK_DIR` atomically, reload systemd, restart `channels-tailnet-8451.service`, and verify the previous mount, sign-in gate, and served assets. Keep the SQLite backup for separate, explicit data recovery.

Run `python3 -B -m unittest test_deploy_poseidon` for the disposable release fixtures. They do not contact Poseidon.

## Controls and limits

The registry owns each topic’s name, pin, and optional emoji, even before its first session exists. Topics sort pinned first, then by recent activity. Names, emoji, order and bookmarks survive sign-in on another device. Appearance and unsent drafts are not server-synced.

Electric blue is the default appearance. In **App settings → Appearance**, choose a fixed theme or turn on **Use system setting** and choose separate Light and Dark themes. System mode starts with Mist and Electric blue. Turning it off restores your fixed theme. Choices apply immediately and are saved in this browser.
The Compact Stack wing appears in the header, on fresh browser tabs, and in new installs. The header mark follows the selected palette. Reload a browser tab if it still shows the old favicon.

Wings is the new display name for Channels. Existing installs, bookmarks, and browser settings keep the same identity. Some browsers or home-screen launchers may retain the old display name until they refresh the app metadata.

For an existing install, reopen Wings and accept **Review app update** if Chrome offers it. Browsers and launchers control when or whether installed icons refresh; reloading a tab does not update a pinned shortcut. If the old icon persists, remove the shortcut and add it again from the browser (Safari: **Share → Add to Home Screen**). If reinstalling, avoid clearing site data and check that device notifications are still enabled.

Three dots above the input indicate a reply in progress. On connection loss, Wings keeps loaded topics, history and drafts in view, retries automatically with capped backoff, and refreshes history before re-enabling Send. Automatic recovery never resends. To interrupt an active reply, open **Topic actions → Stop**.

During a running reply, the Send button changes to **Steer** (a bent arrow). Press it or Enter to offer text guidance without stopping Hermes. If the reply finishes before Hermes can use the guidance, stock Hermes may run it as a follow-up. Attachments are not supported for steering. A refused or unconfirmed request keeps the draft; Wings never retries it automatically.

**Start fresh** is not stock reset or compression. Stock reset can keep the logical ID while losing the prior display projection and pin; compression continues the same conversation. Wings instead creates an empty hidden GUI session by idempotent request, checks it is empty, and appends its binding to the topic in one SQLite transaction. A generation is identified by the immutable current binding ID. The proxy compares it under the same lock as admission, interrupt and rotation. A stale draft needs explicit review; an uncertain send is never silently replayed.

Open **Topic actions → Topic settings** to edit the name or instructions directly, or to start fresh. Names and instructions save automatically when you leave the field. Instructions survive **Start fresh** and are included as plain text in each subsequent Wings message to Hermes, including in history. Clear the box to stop including them. The example placeholder is never sent.

In **Topic settings → Topic emoji**, type or paste one emoji, or clear the field to remove it. It autosaves when you leave the field and appears in the topic list and chat header. Color is the default. Turn on **App settings → Appearance → Monochrome topic emoji** for two neutral shades that adapt to the theme. The rocket beside the switch previews the current style. The switch applies immediately in this browser and does not change saved emoji.

**App settings** sets the default model family and thinking level for this Wings workspace. In **Topic actions → Topic settings**, choose **App default** to inherit both, or select a family for that topic. Changes autosave, with a toast on exit. Topic overrides survive **Start fresh** and take precedence over app defaults. Existing Codex and Claude selections keep their settings. If a saved selection becomes unavailable, sending keeps the draft and asks you to revisit settings.

The model family picker in App and Topic settings overlays nearby controls without moving them. Use the arrow keys to move through choices, and Escape to dismiss the list and return focus to its trigger.

On desktop, the provider check keeps the settings below the model controls in place when it finishes.

The picker uses stock `model.options` with `explicit_only: true`. It shows families only from authenticated native provider rows and chooses the first matching stock model that Hermes does not mark unavailable. Hermes can supply a cached or curated catalog, not a live entitlement check for every model; network, quota, or account access can still cause a turn to fail.

Wings uses stock `prompt.submit.model_override` to set the provider and model for each send without changing the profile default. Run the proxy in the matching stock Hermes Python environment for the Codex and Claude thinking mappings. Google AI Studio (Gemini), DeepSeek, and xAI API (Grok) use Hermes’s existing thinking policy: stock inventory reports capabilities but not reliable, model-specific choices for those routes. No thinking override is sent for them.

Other routes remain stock-only: xAI OAuth and Vertex AI have distinct authentication and routing paths not verified by these fixtures. Direct OpenAI API is separate from Codex and has overlapping family names; Wings does not conflate the two routes. Aggregators and custom providers have endpoint-specific catalogs and no stock family mapping that Wings can use without guessing.

The browser pages through each Wings generation’s transcript and reads verified media receipts from Hermes. Every topic uses a **Fresh context** separator while keeping earlier Wings messages visible. Only the new message and its attachments go to the current session. This isolates conversational history, not the operator's profile, shared memory, skills, tools or filesystem. Start fresh does not delete or duplicate messages or files. Removing histories or media in Hermes affects Wings too; stock retention, compression and projection limits still apply.

Assistant replies render Markdown, including headings, lists, links, tables and code blocks. Raw HTML stays text, and Markdown images never load; verified Wings attachments still appear inline. The pinned `markdown-it.mjs` is the upstream `markdown-it@15.0.3` browser ES module from npm (MIT, see `markdown-it-LICENSE.txt`).
Links in assistant replies use the current palette, show the keyboard focus ring, and wrap long URLs on narrow screens. They open in a new tab. Use the **Underline message links** switch under **App settings → Message links** to always underline them in this browser. The switch is off by default.

Legacy or messaging histories are not adopted. Search, Files and Jump operate within the open topic. General reply downloads require a standalone `MEDIA:` line in a completed reply naming a file directly inside `$HERMES_HOME/cache/generated/files`. Wings verifies the persisted turn and returns an attachment-only download; it does not publish a general filesystem route. The old Runs queue, all-topic search, delete/restore and approval prompts are not wired.

### Scheduled results

Wings displays stock Hermes cron notes from its linked local sessions. A Hermes job with `deliver: origin` and a local chat origin writes the result into that chat without another model turn. Wings labels it **Scheduled result** rather than a user message. Telegram-origin jobs do not change destinations automatically. Start fresh keeps earlier sessions and their notes visible, but does not retarget the originating job. Push notifications and cron management are separate.

The topic list badge counts unread Hermes replies and scheduled results, including replies that finish while Wings is closed. It shows 1–9 or an unnumbered dot for 10 or more. Opening the topic in the foreground clears the badge once the latest unread message loads. Read state is shared across your signed-in devices.

Open **App settings → View scheduled jobs** to see this Hermes profile’s jobs, their schedules, next runs in your device’s time zone, and configured destinations. This view is read-only and does not expose job prompts, scripts, or run history.

#### Web Push

With Web Push enabled on the server, turn on **Scheduled results**, **New replies**, or both in **App settings → Notifications**. The switches are independent and apply only to this device. Existing preferences carry over. Your own messages never trigger alerts. Alert text is limited to “New message” or “New scheduled result.” A reply alert opens its topic; a scheduled alert scrolls to the result if it is still available. Turn off both switches or block notifications in your browser or device settings to stop all alerts.

Web Push works without an open Wings tab on supported browsers. On iPhone or iPad, open Wings from the Home Screen (iOS/iPadOS 16.4+). The browser and OS control delivery, including after the browser quits, while the device is offline, and in Focus or battery-saving modes. This is best-effort, not a delivery guarantee. Telegram delivery and Hermes scheduling are unchanged.

On Android Chrome and other browsers that show notification action buttons, **Mark as read** clears the topic’s unread count without opening Wings, but only if the alert still matches its latest unread event. Swiping an alert away does not mark it read. If the action is unavailable, or Wings is offline or signed out, open the topic to read it instead.

On iOS/iPadOS, the Wings Home Screen icon shows the total unread count when Badges are enabled in system notification settings. The count includes unread replies and scheduled results across all topics, regardless of which alert types are enabled. It updates when you open Wings and during real pushes if the device can reach Wings and is signed in. Reads on another device can leave the icon out of date until the next refresh.

Run the existing private Matrix publisher with the current `matrix_projection.py`, install `pywebpush==2.2.0` in the proxy Python environment, and start the proxy with `--push-config /private/push.json` alongside `--matrix-index`. The config holds a persistent URL-safe unpadded P-256 private scalar (`private_key`) and an operator contact (`subject`, a `mailto:` URI). Keep the config private and back up the key; changing it requires new device subscriptions. The proxy sends only to the allowlisted browser push providers. It uses the publisher’s existing metadata-only activity projection, checks exact Wings bindings, skips activity before opt-in, and expires events after 15 minutes. The publisher and sender poll independently, so alerts can lag the timeline; a prolonged outage or busy profile can skip alerts.

Run `python -m unittest test_channels_push` in the proxy environment and `node --test push-worker.test.mjs` for unread state, delivery, and worker behavior. Verify Notification Center buttons and Home Screen badges on physical Android and iOS devices.

## Rendered UI regression

The timeline and composer contract is in [UI-DECISIONS.md](UI-DECISIONS.md). The [runner](e2e/run.py) starts a disposable, password-gated stock Hermes on loopback, with a fresh profile and SQLite registry per check. It uses synthetic topics and a local deterministic model, with no production URL or credentials.

```sh
# Linux, Python 3.11+, Node 22+, npm and uv. Use a separate stock checkout.
git clone --branch v0.23.4 --depth 1 https://github.com/NousResearch/hermes-agent.git /tmp/channels-e2e-hermes
uv sync --project /tmp/channels-e2e-hermes --locked --extra web --extra sms  # sms supplies the proxy's aiohttp dependency

export PLAYWRIGHT_BROWSERS_PATH="${XDG_CACHE_HOME:-$HOME/.cache}/channels-e2e-playwright"
npm --prefix e2e ci
npm --prefix e2e exec -- playwright install --only-shell chromium
python3 -B e2e/run.py /tmp/channels-e2e-hermes --artifacts "$(mktemp -d)/receipts"
```

The runner requires the stock revision pinned in `e2e/run.py`; do not point it at a real profile. If Chromium lacks system libraries, install the ones reported by Playwright. Use `--suite model-families` (or another suite below) and `--device phone|desktop` to narrow the JSON receipts and screenshots.

- [Timeline and composer](e2e/native-timeline.browser.mjs): native transcript paging, accessible speaker roles, reply progress and Stop, literal user text and assistant Markdown, retained history across Start fresh and reload, and search jumping back to an earlier turn.
- [Accepted history](e2e/accepted-history.browser.mjs): withhold events and exact transcript rows, show a same-text decoy with the wrong submission ID, and drop an admission acknowledgment. A separate signed-in socket verifies the unmodified stock terminal receipt and matching transcript row IDs; reconnect and Resume sending must not replay a prompt.
- [Active steering](e2e/active-steering.browser.mjs): steer the same Hermes turn through a tool boundary, verify stale topic and execution refusals and draft preservation, and exercise stock late guidance and dropped acknowledgments without a Wings retry.
- [Topic loading](e2e/topic-loading.browser.mjs): verify viewport-sized static placeholders on slow cold loads, no placeholder flash on fast loads, and retained rows on warm reconnect.
- [Topic emoji](e2e/topic-emoji.browser.mjs): set, change, clear, and reject extra emoji; verify color by default, both monochrome shades in light and dark themes, browser-local persistence, and accessible topic names.
- [Model families](e2e/model-families.browser.mjs): check signed-in family filtering, saved defaults and overrides, and the provider, model and protocol of the actual stock inference requests using loopback endpoints.

On Linux x86-64, if Playwright downloads Chromium but stalls extracting it, unpack the same pinned [Chrome Headless Shell archive](https://cdn.playwright.dev/builds/cft/147.0.7727.15/linux64/chrome-headless-shell-linux64.zip) with `unzip -o <archive> -d "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1217"` and run the Python command above.

Run `node reconnect.browser.cjs` against an isolated, password-gated instance with working local inference. Set `CHANNELS_ORIGIN`, `CHANNELS_USER`, and `CHANNELS_PASSWORD_FILE`; optionally set `PLAYWRIGHT_MODULE`, `CHROMIUM`, and `CHANNELS_SCREENSHOTS`. The test creates synthetic topics and verifies both cold-start and in-conversation recovery on phone and desktop.

For image or attachment-control changes, run `../proof/paperclip_measure.py . phone` and `../proof/paperclip_measure.py . desktop` with the same stock venv and clean environment. The fixture measures the paperclip’s painted bounds and keyboard target; it also checks the actual model image parts, stock tool output, exact inline bytes and reload, upload refusal and draft recovery.

