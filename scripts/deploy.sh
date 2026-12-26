#!/usr/bin/env bash
# Build the web UI, copy the runtime tree to the server, and restart the LaunchAgent.
# Settings come from ~/.config/better-hue-lights/deploy.env, or the file that BETTER_HUE_LIGHTS_DEPLOY_ENV names.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

env_file=${BETTER_HUE_LIGHTS_DEPLOY_ENV:-$HOME/.config/better-hue-lights/deploy.env}
names=(BETTER_HUE_LIGHTS_LOGIN_HOME BETTER_HUE_LIGHTS_SSH_TARGET BETTER_HUE_LIGHTS_SSH_HOST BETTER_HUE_LIGHTS_SSH_HOST_KEY_ALIAS BETTER_HUE_LIGHTS_REMOTE_ROOT BETTER_HUE_LIGHTS_SITE_URL)

refuse() {
  printf 'deploy refused: %s\n' "$1" >&2
  exit 2
}

[[ -f "$env_file" ]] || refuse "$env_file does not exist. Copy scripts/deploy.env.example there and fill it in."

# Only the file counts, so a value left over in the environment cannot stand in for a missing one.
unset "${names[@]}"
# shellcheck source=scripts/deploy.env.example
source "$env_file"

missing=()
for name in "${names[@]}"; do
  [[ -n "${!name:-}" ]] || missing+=("$name")
done
[[ ${#missing[@]} -eq 0 ]] || refuse "$env_file does not set ${missing[*]}."

# rsync --delete runs below this folder and the remote shell reads it unquoted.
folder='^(/[A-Za-z0-9._-]+)+/better-hue-lights$'
[[ $BETTER_HUE_LIGHTS_REMOTE_ROOT =~ $folder ]] || refuse "BETTER_HUE_LIGHTS_REMOTE_ROOT must be an absolute path that ends in /better-hue-lights and has only letters, digits, dots, dashes and underscores."
# rsync splits its -e string on spaces.
word='^[A-Za-z0-9][A-Za-z0-9@._:-]*$'
for name in BETTER_HUE_LIGHTS_SSH_TARGET BETTER_HUE_LIGHTS_SSH_HOST BETTER_HUE_LIGHTS_SSH_HOST_KEY_ALIAS; do
  [[ ${!name} =~ $word ]] || refuse "$name must be one host name or address."
done

login_home=$BETTER_HUE_LIGHTS_LOGIN_HOME
ssh_target=$BETTER_HUE_LIGHTS_SSH_TARGET
remote_root=$BETTER_HUE_LIGHTS_REMOTE_ROOT
site_url=${BETTER_HUE_LIGHTS_SITE_URL%/}
ssh_cmd=(ssh -o "HostName=$BETTER_HUE_LIGHTS_SSH_HOST" -o "HostKeyAlias=$BETTER_HUE_LIGHTS_SSH_HOST_KEY_ALIAS" -o BatchMode=yes)
rsync_rsh="${ssh_cmd[*]}"

bun run web:build

HOME="$login_home" rsync -az --delete -e "$rsync_rsh" \
  "$root/src/" "$ssh_target:$remote_root/src/"
HOME="$login_home" rsync -az --delete -e "$rsync_rsh" \
  "$root/certs/" "$ssh_target:$remote_root/certs/"
HOME="$login_home" rsync -az --delete -e "$rsync_rsh" \
  "$root/schemas/" "$ssh_target:$remote_root/schemas/"
HOME="$login_home" rsync -az --delete -e "$rsync_rsh" \
  "$root/web/dist/" "$ssh_target:$remote_root/web/dist/"
HOME="$login_home" "${ssh_cmd[@]}" "$ssh_target" "mkdir -p $remote_root/scripts"
HOME="$login_home" rsync -az -e "$rsync_rsh" \
  "$root/scripts/render-scene-thumb.py" "$root/scripts/bake-thumbs.ts" \
  "$ssh_target:$remote_root/scripts/"
HOME="$login_home" rsync -az -e "$rsync_rsh" \
  "$root/package.json" "$root/bun.lock" "$root/tsconfig.json" \
  "$root/README.md" "$root/LICENSE" "$root/NOTICE" \
  "$ssh_target:$remote_root/"

HOME="$login_home" "${ssh_cmd[@]}" "$ssh_target" \
  "set -euo pipefail; cd $remote_root; /opt/homebrew/bin/bun install; launchctl kickstart -k gui/\$(id -u)/dev.flyingrobots.better-hue-lights"

ready=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS -m 8 -o /dev/null "$site_url/"; then
    ready=1
    break
  fi
  sleep 0.5
done
if [[ "$ready" -ne 1 ]]; then
  printf '%s did not answer after deploy\n' "$site_url" >&2
  exit 1
fi

# The Bun snippet is single-quoted on purpose so the shell leaves it alone.
# shellcheck disable=SC2016 # bun -e body must not expand in the shell
curl -fsS -m 15 "$site_url/api/house" | bun -e '
  const house = await Bun.stdin.json();
  if (house.error) {
    console.error(house.error);
    process.exit(1);
  }
  console.log(`deployed rooms=${house.rooms.length} lights=${house.lights.length} scenes=${house.scenes.length}`);
'
