# Channels on stock Hermes Webapp

Channels is a static browser UI for stock Hermes. The picker contains ordinary editable conversations: existing web topics and, if configured, topics seeded from The Matrix. A bookmark identifies the Channels topic, not its current execution session. Hermes authenticates the owner, runs inference and persists all messages and media. The narrow proxy owns only topic metadata and links to stock local bindings. No Telegram client, message sync, Node chat backend, transcript replica or inference credential.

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
- A fresh stock ticket per `/api/ws` connection. The proxy checks the exact browser origin. Stock authorizes local session, transcript, receipt and admission operations on that connection. The separate Telegram viewer accepts only a listed native topic ID and an optional opaque continuation on the same signed-in socket. The signed-in **operator** is the trust boundary; this is not a multi-tenant chat service. The browser cannot select a backend, profile, Telegram chat, thread or session.
- Images and videos use `/media/{images,videos}/<name>`. The proxy constructs a stock managed download or stream request within the configured generated-media tree; it does not open the media path locally. Video byte ranges pass through. No raw `/api/fs/*` or `/api/files/*` URL is published.
- The UI attaches outputs from the producing turn, not arbitrary path mentions. Generated images need the matching successful image tool result and reply `MEDIA:` marker. A successful exact-turn `video_generate.video` result can supply a clip even when stock omits the marker. Media URLs are owner-scoped mutable names, **not** per-reply grants or immutable copies: playback needs the original generated file to remain available.

## Image attachments

Use **Attach images** on phone or desktop. Select up to three PNG, JPEG, GIF or WebP images, at most 5 MiB each. Preview and remove them before sending. A caption is optional; for an image-only turn, stock supplies its normal model prompt. Draft images stay in this tab, scoped to the topic. Rejected uploads keep both caption and images. If admission is uncertain, check history before manually resuming; Channels does not resend. The transcript and **Files** show admitted images and verified assistant output, with preview and Jump. Files that Hermes removes may stop displaying.

The proxy accepts same-origin binary POSTs only at `/media/uploads/<submission>/<caption-present>`. It validates size, MIME and magic before translating to stock `POST /api/chat/image-upload`, without caller filenames, paths or profile selectors. Stock authenticates the request with the owner's cookie. The WebSocket accepts only that submission's signed upload handles, not stock `attachments` paths; Channels checks the current topic fence before translating the handles into stock `prompt.submit` attachments. Stock commits and routes the images using the active model's normal vision configuration.

On history reads, Channels recognizes stock user-row image references only for its own signed upload names, bound to the stock submission ID and content digest. `/media/inputs/…` maps those names only into `cache/documents/native-inputs` and uses the authenticated stock `/api/media` read, verifying the MIME and exact hash before streaming bytes back. No generic stock upload, media, or filesystem route is published. The proxy stores neither bytes nor messages; keep the existing `links.sqlite`, now including its image signing key, paired with its stock profile. Legacy retained layouts outside the stock media roots are not exposed. The existing exact-turn generated image/video checks and managed endpoints remain separate; assistant path mentions are not attachments.

## Topics seeded from The Matrix

`--matrix-index /matrix/index.json` enables a bounded import for the initiating forum (`-1003793107358`). An eligible thread must appear in the fixed profile's directory and current shared route, with matching stock origin and default transport. The metadata publisher omits missing, ambiguous and per-user routes; it publishes canonical chat/thread and directory label, **never a Telegram session ID or messages**. No raw directory or database HTTP route.

Channels uses `(chat_id, thread_id)` to recognize an import and to resolve its read-only source, never as a conversation destination. Each import gets its own opaque bookmark and owner-editable metadata in `links.sqlite`. A directory name is displayed without the `The Matrix / ` prefix. A generated `topic N` label becomes `Topic N`, explicitly marked **Suggested name**, not presented as a discovered forum title. Distinct topics may have identical names. Rename and pin work before the first message. Refresh cannot overwrite a custom name, duplicate a topic or erase a native conversation because its source is no longer eligible.

Opening a bookmark does not create an execution session. The first send creates one hidden, empty **local GUI** session through stock Webapp, then submits to that session. Start fresh in an unused topic replaces only its empty-context token. In a used topic it adds another stock binding behind the same bookmark; all earlier Channels turns remain scrollable. The local conversation starts empty. Telegram is never a send destination; the recorded Telegram text is not included in the model's input.

`python3 -IB matrix_projection.py --dry-run /opt/data` prints counts and only approved fallback samples. The private service refreshes its metadata input once a minute. A source outage stops new imports, not access to already-imported topics. Stock GUI provenance still filters the web picker; scheduled jobs and the hidden execution bindings do not become topics.

### Reading the unified timeline

Opening an imported topic shows verified Telegram text and private Channels replies in one timeline in Hermes record order. Neither side shows author or role labels; Telegram rows have a small source-only footer. **Load older Telegram messages** pages backwards within the current verified segment, never across Telegram resets. The reader returns the existing stock row order along with role and plain text; no markup, media or executable links. Search, Files and model context remain Channels-only. Leaving the topic or disconnecting clears its Telegram rows; Channels writes no transcript cache. An ordinary web topic makes no Telegram history request.

`--history-socket /history/view.sock` connects the proxy to the private per-page reader. The serving container has no Hermes database mount. A separate network-isolated, read-only worker checks the current directory, routing authority, session origin and exact row membership before each page; it never resumes a Telegram session, calls the stock transcript RPC or contacts Telegram. Stale continuation or failed verification clears only the Telegram rows and leaves the Channels composer usable. Older session IDs, lineage links, other thread rows, hidden/tool/system messages and provider-only fields are not alternative sources.

The reader requires a current, uniquely bound physical session. Showing assistant or unkeyed user rows also requires evidence that stock created the session for that route, not that a later switch stamped the same peer columns onto it. For eligible older records with an ambiguous local creation clock, only user rows whose stock delivery stamp independently matches the forum, thread and Telegram message ID qualify. An adjacent assistant row is not proof. Structured, hidden, credential-shaped or otherwise unsuitable content is omitted, not replaced with a model summary. Pages scan a bounded window; an empty page can still offer an older page.

## Release boundary

Pair a private state directory with exactly one stock Webapp/profile. Back it up with that profile; never replace a used registry with an empty file. Do not roll an old single-session UI over a used registry: it cannot reconstruct linked topics. No import of historical Channels chat stores is required. The previous Node release (`298cc02`) and older rollout handoffs describe a different architecture.
## Controls and limits

For original web topics, the first binding owns stock rename and pin. For imported topics, the server-side registry owns both, independent of whether a session exists. Topics sort pinned first, then by recent activity. Names, order and bookmarks survive sign-in on another device. Appearance and unsent drafts are not server-synced.

Three dots above the input indicate a reply in progress. Routine composer status is announced to screen readers; reconnect and draft recovery appear separately when needed. To interrupt an active reply, open **Topic actions → Stop**.

**Start fresh** is not stock reset or compression. Stock reset can keep the logical ID while losing the prior display projection and pin; compression continues the same conversation. Channels instead creates an empty hidden GUI session by idempotent request, checks it is empty, and appends its binding to the topic in one SQLite transaction. A generation is identified by the immutable current binding ID. The proxy compares it under the same lock as Channels admission, interrupt and rotation. A stale draft needs explicit review; an uncertain send is never silently replayed.

The browser reads each Channels generation’s transcript and verified media receipts from Hermes. A fresh context is marked at its first Channels message (or at the composer while still empty) in a unified timeline; ordinary web topics retain their **Fresh context** separator. Only the new message and its attachments go to the current session. This isolates conversational history, not the operator's profile, shared memory, skills, tools or filesystem. Start fresh does not delete or duplicate messages or files. Removing histories or media in Hermes affects Channels too; stock retention, compression and projection limits still apply.

Legacy or messaging histories are not adopted. Search, Files and Jump operate within the open topic. The old Runs queue, scheduling, general file uploads, all-topic search, unread counts, delete/restore, approval prompts and model picker are not wired. Without a stock terminal receipt and matching successful output, the UI does not invent an assistant attachment.

## Rendered UI regression

The timeline and composer contract is in [UI-DECISIONS.md](UI-DECISIONS.md). Run [the browser test](unified-timeline.browser.mjs) against the disposable stock fixture, not the live service. From this checkout in the Channels workspace, with the fixture tools and stock install present:

```sh
for device in phone desktop; do
  env -i HOME="$PWD" PATH=/usr/local/bin:/usr/bin:/bin \
    /opt/hermes/.venv/bin/python -IBu ../proof/unified_acceptance.py \
    "$device" . unified-timeline.browser.mjs || exit
done
```

The runner supplies local Chromium and Playwright, uses stock password sign-in, seeds only synthetic records, and removes each fixture profile. Each run prints the receipt path.

For image changes also run `../proof/native_images_acceptance.py phone` and `../proof/native_images_acceptance.py desktop` with the same stock venv and clean environment. The fixture checks the actual model image parts, stock tool output, exact inline bytes and reload, upload refusal and draft recovery.

