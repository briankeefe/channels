# Host Wings on macOS with an existing Hermes install

These steps run both the Hermes gateway and Wings on the Mac, without Docker or a second Hermes profile. The commands were exercised on Linux with the stock Hermes `v0.23.4` source installer. Native macOS hosting has not been verified yet. This path is for the [Hermes CLI/source installer](https://hermes-agent.nousresearch.com/docs/getting-started/installation#linux--macos--wsl2), not the bundled Hermes Desktop app. Do not reinstall or downgrade Hermes for Wings.

## Select your existing profile

Use the same macOS account, Hermes data root, and profile as your existing single-profile gateway. The examples use the default profile and Webapp port. Keep the gateway's current port if different, and choose a free Wings port. You need Git, [uv](https://docs.astral.sh/uv/getting-started/installation/), and a Chromium browser for `wings.localhost`.

Paste this block in both terminals, adjusting paths and ports before continuing. For a named profile, set `HERMES_PROFILE_NAME` to its existing name. `hermes --version` prints the install directory; use it for `HERMES_SOURCE` if yours is elsewhere. Stop if the config file or install directory doesn't match your gateway.

```sh
HERMES_ROOT="$HOME/.hermes"
HERMES_PROFILE_NAME=default
HERMES_SOURCE="$HERMES_ROOT/hermes-agent"
WINGS_CHECKOUT="$HOME/wings"
WINGS_STATE="$HOME/Library/Application Support/Wings/$HERMES_PROFILE_NAME"
WEBAPP_PORT=9120
WINGS_PORT=8500
WINGS_ORIGIN="http://wings.localhost:$WINGS_PORT"
export HERMES_HOME="$HERMES_ROOT"
if [ "$HERMES_PROFILE_NAME" != default ]; then
  export HERMES_HOME="$HERMES_ROOT/profiles/$HERMES_PROFILE_NAME"
fi
test -f "$HERMES_HOME/config.yaml" && hermes -p "$HERMES_PROFILE_NAME" --version
```

If this profile already has a Wings registry, point `WINGS_STATE` to the directory containing that `links.sqlite`. Otherwise use a private directory unique to this Hermes profile. Never use one registry with two profiles or two Wings processes. See [backups](operations.md#backups-and-upgrades).

## Enable the gateway Webapp and sign-in

Skip configuration that already matches. If this gateway currently serves a different browser URL, changing the origin can break existing access. Do not reconfigure a shared or multiplexed gateway for this setup. Back up the profile before changing its settings. The commands below save a private copy of `config.yaml` and set only named keys; they do not replace the profile or import sessions into Wings.

```sh
(umask 077 && backup=$(mktemp "$HERMES_HOME/config.yaml.before-wings.XXXXXX") &&
  cat "$HERMES_HOME/config.yaml" > "$backup" && printf 'Saved %s\n' "$backup")
```

Run only the settings commands you need, after the backup succeeds:

```sh
hermes -p "$HERMES_PROFILE_NAME" config set webapp.enabled true
hermes -p "$HERMES_PROFILE_NAME" config set webapp.host 127.0.0.1
hermes -p "$HERMES_PROFILE_NAME" config set webapp.port "$WEBAPP_PORT"
hermes -p "$HERMES_PROFILE_NAME" config set webapp.public_url "$WINGS_ORIGIN"
```

Keep existing password credentials. If no password sign-in is configured, run `hermes -p "$HERMES_PROFILE_NAME" dashboard password --username owner` and enter the password at the hidden prompt. The command configures credentials for the Webapp; do not run `hermes dashboard` to start the server. Bare `localhost` and `127.0.0.1` can skip the stock sign-in gate. Use `wings.localhost` for the browser and `127.0.0.1` for the listener.

If Hermes is already running and the settings changed, restart it using its existing launcher or service manager. Do not start a second gateway for the same profile. If it is stopped and not managed by a service, run this in the first terminal:

```sh
export HERMES_DASHBOARD_FILES_ROOT="$HERMES_HOME/cache/generated"
hermes -p "$HERMES_PROFILE_NAME" gateway run --no-supervise
```

`HERMES_DASHBOARD_FILES_ROOT` constrains the stock file routes to generated files. To use this constraint with an already-managed gateway, set it in the gateway's actual service environment, not the Wings terminal. Limit writes to that directory to trusted processes.

## Start Wings

In the second terminal, use the Python environment selected by Hermes's package manager. Wings needs `aiohttp` and the matching stock model adapters. This lookup reads the installed selection rather than guessing `.venv/bin` or changing Hermes's dependencies. `uv` supplies a bootstrap Python for the lookup only.

```sh
WINGS_PYTHON=$(cd "$HERMES_SOURCE" && uv run --no-project --python 3.14 python -EB -c \
  'from pathlib import Path; from pm.environments import project_python; print(project_python(Path.cwd()))') &&
"$WINGS_PYTHON" -IB -c 'import aiohttp, fastapi; from agent.anthropic_adapter import _thinking_kwargs; from agent.reasoning_effort import codex_supported_efforts'
```

If the check fails, stop and confirm the install directory and runtime before continuing. Older source installs without this resolver can use their known Hermes environment's `bin/python` if it passes the same import check. Resolve the Python path again after Hermes updates.

```sh
(umask 077 &&
  { [ -e "$WINGS_CHECKOUT/.git" ] || git clone https://github.com/briankeefe/wings.git "$WINGS_CHECKOUT"; } &&
  mkdir -p "$WINGS_STATE" &&
  "$WINGS_PYTHON" -IB "$WINGS_CHECKOUT/src/proxy.py" \
    --port "$WINGS_PORT" --upstream-port "$WEBAPP_PORT" \
    --profile-home "$HERMES_HOME" --topic-state "$WINGS_STATE/links.sqlite" \
    --public-origin "$WINGS_ORIGIN")
```

Open `http://wings.localhost:8500/` on the Mac (substitute your Wings port). Confirm that a signed-out browser goes to `/login`. Sign in with the Hermes password, create a topic, send a message, then reload the topic URL and check that the reply remains. `403` means to check the exact browser host, scheme and port; `502` means to check the Webapp listener. Press Ctrl+C to stop Wings. Keep its registry path for the next start.

## Optional: private Tailscale access

Use Tailscale Serve's HTTPS **port proxy**, not Funnel or the macOS app's file server. Tailscale documents port forwarding for its [macOS variants](https://tailscale.com/docs/concepts/macos-variants) even where file serving is unavailable. With MagicDNS and HTTPS certificates enabled, check `tailscale serve status` and choose an unused HTTPS port; see the [private access setup](../README.md#private-access-over-tailscale). Serve `http://127.0.0.1:8500` (Wings, not Hermes). Set its advertised HTTPS origin in both `webapp.public_url` and `WINGS_ORIGIN`, with no path, trailing slash or default `:443`, then restart both processes. Keep both listeners on loopback, retain Hermes sign-in, and verify sign-in and a reply from an allowed tailnet device. The old local URL no longer matches. This route has not been exercised on a Mac.

The foreground setup does not install a macOS LaunchAgent for Wings. The [Poseidon release script](operations.md#deploy-verified-main-to-private-poseidon) targets a separate Linux/systemd deployment; Matrix projection and Web Push are optional and not part of this setup.
