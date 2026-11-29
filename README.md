# Wings

Wings is a browser app for [Hermes](https://github.com/NousResearch/hermes-agent).

- 🗂️ **One bookmark for a project that never ends.** Bookmark a Topic for your NAS build. When the chat gets long, start a fresh session at the same link. Earlier messages are still there as long as Hermes keeps them.
- 🛠️ **Pick a model and tell Hermes how you work.** Each Topic can have its own model and instructions, like "Use Docker Compose for this server." Wings sends those instructions with each new message in that Topic.
- 🏠 **Self-host it without patching Hermes.** Run Wings alongside stock Hermes on your home server. To reach it while you're away, [set up private access with Tailscale](#private-access-over-tailscale).

Stock Hermes handles sign-in, runs the model, and stores transcripts and media. Wings serves the browser UI through a Python proxy and stores topic metadata and session bindings in SQLite. It uses one Hermes profile with no separate account or model key.

## Run locally

You need Linux, Git, [uv](https://docs.astral.sh/uv/getting-started/installation/), a current browser, and a model Hermes can access. The setup uses Hermes `v0.23.4`. Ports 8500 and 8501 must be free. The `sms` extra supplies `aiohttp` for the Wings proxy.

Already running native Hermes on a Mac? See [Host Wings on macOS with an existing Hermes install](docs/macos.md) for the setup and verification status.

### 1. Install Wings and Hermes

Run steps 1 through 3 in the same shell. Leave any existing Hermes gateway alone.

```sh
export WINGS_ROOT="$HOME/wings-workspace"
mkdir -m 700 "$WINGS_ROOT" &&
git clone --depth 1 https://github.com/briankeefe/wings.git "$WINGS_ROOT/wings" &&
git clone --branch v0.23.4 --depth 1 https://github.com/NousResearch/hermes-agent.git "$WINGS_ROOT/hermes-agent" &&
uv sync --project "$WINGS_ROOT/hermes-agent" --locked --extra web --extra sms
```

### 2. Create the profile and login

Choose a password for the `owner` login. The profile config contains its hash and a signing secret.

```sh
umask 077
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

Use `wings.localhost`; this Hermes release skips the sign-in form when both the bind address and public URL use bare `localhost` or `127.0.0.1`. Wings needs the form and doesn't support token-only mode or private launch links. Restrict writes to the generated-files directory to the operator and trusted processes.

### 3. Choose a model and start Hermes

Select a model for this profile. See the [Hermes provider guide](https://hermes-agent.nousresearch.com/docs/integrations/providers) for API keys and OAuth. The `owner` password only signs you into Wings.

```sh
.venv/bin/python -B -m hermes_cli.main model
.venv/bin/python -B -m hermes_cli.main gateway run --no-supervise
```

### 4. Start Wings and send a message

In a second terminal:

```sh
WINGS_ROOT="$HOME/wings-workspace"
cd "$WINGS_ROOT/wings"
"$WINGS_ROOT/hermes-agent/.venv/bin/python" -IB src/proxy.py \
  --port 8500 --upstream-port 8501 \
  --profile-home "$WINGS_ROOT/profile" \
  --topic-state "$WINGS_ROOT/state/links.sqlite" \
  --public-origin http://wings.localhost:8500
```

Open [http://wings.localhost:8500/](http://wings.localhost:8500/) and sign in as `owner` on Hermes's `/login` page. Choose **New topic** and send a message. Reload to check that the same URL opens the conversation. Use Ctrl+C to stop the foreground processes and keep the same profile and registry paths when restarting.

To remove a topic, open **Topic settings** → **Delete topic** and confirm. Wings removes the topic, its settings and unread state, and its links to Hermes sessions. Its bookmark stops working, and imported topics do not come back on refresh. This cannot be undone in Wings. Hermes keeps its sessions, transcripts, and files; any running reply continues there.

To attach a copied PNG, JPEG, GIF, or WebP image, paste it into the message field. Review or remove the preview before choosing **Send**. If your browser or paste menu doesn't provide the image, use **Attach files**.

- `403`: Open the exact `--public-origin`. Wings checks `Host` and requires a matching `Origin` on POSTs and WebSocket upgrades.
- `502`: Check that Hermes is listening on `127.0.0.1:8501`.
- No sign-in form: Check `webapp.public_url` and `dashboard.basic_auth` in the Hermes profile.
- Sign-in works but messages fail: Check the provider credentials and model endpoint in Hermes.

## Private access over Tailscale

Join the host and client devices to your tailnet. Enable MagicDNS and [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates), then run [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) on the host if HTTPS port 443 is free:

```sh
tailscale serve --https=443 http://127.0.0.1:8500
```

Set `webapp.public_url` in `$WINGS_ROOT/profile/config.yaml` to the HTTPS origin Serve prints. Restart Hermes, then restart Wings with the same `--public-origin`. Omit the path and trailing slash. Leave out `:443` for default HTTPS and include the port if it differs. Keep both listeners on loopback and leave Hermes sign-in enabled. The old local URL no longer matches. Open the new URL from an allowed device, sign in, and send a message to check the WebSocket.

Restrict access through your tailnet policy. Don't use Funnel or forward either port from your router. The device name can appear in public Certificate Transparency logs. Unlike `http://wings.localhost` on the host, HTTP over the tailnet isn't a secure browser context. Use tailnet HTTPS for browser install and [Web Push](docs/operations.md#web-push). See the [Serve CLI reference](https://tailscale.com/docs/reference/tailscale-cli/serve) for persistent `--bg` mode.

## Screenshots

![Wings on desktop with full-color topic emoji beside the Weekend garden conversation](docs/screenshots/wings-desktop.png)

<img src="docs/screenshots/wings-phone.png" width="280" alt="Wings on a phone showing the Topics list with full-color emoji">

## Further reading

- [Operations](docs/operations.md): backups, private deployment, Web Push, and proxy boundaries.
- [Contributing](docs/contributing.md): repository layout and verification.
- [Contributor and agent guidance](src/AGENTS.md): checkout, UI, and handoff rules.
- [UI decisions](docs/UI-DECISIONS.md): the timeline and composer contract.

Wings vendors `markdown-it@15.0.3` under the [MIT license](src/markdown-it-LICENSE.txt).

