#!/usr/bin/env bash
# Воспроизводит звук уведомления Claude Code с градуированным fallback.
# Аргумент: stop | notify
#   stop   — один короткий звук (по завершении задачи)
#   notify — три звука / привлекающий внимание (нужно подтверждение)
#
# Порядок попыток:
#   1. paplay — Linux PulseAudio (работает в WSLg, если установлен pulseaudio-utils)
#   2. powershell.exe — Windows-звук через WSL Interop (если включён)
#   3. printf '\a' >&2 — терминальный bell (fallback)

set -u
mode="${1:-stop}"

# Громкость 0..65536 (65536 = 100%). Переопределяется через env CLAUDE_SOUND_VOLUME.
VOLUME="${CLAUDE_SOUND_VOLUME:-49152}"

LINUX_STOP="/usr/share/sounds/freedesktop/stereo/complete.oga"
LINUX_NOTIFY="/usr/share/sounds/freedesktop/stereo/message.oga"
WIN_STOP='C:\Windows\Media\Windows Ding.wav'
WIN_NOTIFY='C:\Windows\Media\Windows Notify.wav'
PWSH="/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"

play_paplay() {
  command -v paplay >/dev/null 2>&1 || return 1

  # Codex hooks started by the VS Code extension can miss the desktop session
  # variables after a restart. Try every stable PulseAudio endpoint instead of
  # trusting the first socket path that merely exists.
  local runtime_dir="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "$runtime_dir" ]; then
    export XDG_RUNTIME_DIR="$runtime_dir"
  fi

  local sound_file
  case "$mode" in
    stop)   sound_file="$LINUX_STOP" ;;
    notify) sound_file="$LINUX_NOTIFY" ;;
  esac

  play_paplay_with_server() {
    local server="$1"
    if [ -n "$server" ]; then
      PULSE_SERVER="$server" paplay --volume="$VOLUME" "$sound_file" 2>/dev/null
    else
      env -u PULSE_SERVER paplay --volume="$VOLUME" "$sound_file" 2>/dev/null
    fi
  }

  play_paplay_at_socket() {
    local socket_path="$1"
    [ -S "$socket_path" ] || return 1
    play_paplay_with_server "unix:$socket_path"
  }

  # Preserve an explicitly configured server, but recover if it is stale.
  if [ -n "${PULSE_SERVER:-}" ] && play_paplay_with_server "$PULSE_SERVER"; then
    return 0
  fi

  # WSLg owns these sockets and recreates them on every WSL start. Prefer them
  # to /run/user/<uid>/pulse/native, which can survive without a listening
  # server and otherwise causes a silent "Connection refused" after reboot.
  local wslg_socket="${CODEX_WSLG_PULSE_SOCKET:-/mnt/wslg/PulseServer}"
  local wslg_runtime_socket="${CODEX_WSLG_RUNTIME_PULSE_SOCKET:-/mnt/wslg/runtime-dir/pulse/native}"
  if play_paplay_at_socket "$wslg_socket"; then
    return 0
  fi
  if [ "$wslg_runtime_socket" != "$wslg_socket" ] && play_paplay_at_socket "$wslg_runtime_socket"; then
    return 0
  fi

  if play_paplay_at_socket "$runtime_dir/pulse/native"; then
    return 0
  fi

  # Last PulseAudio attempt allows autospawn on a regular Linux desktop.
  play_paplay_with_server ""
}

play_powershell() {
  [ -e /proc/sys/fs/binfmt_misc/WSLInterop ] || return 1
  [ -x "$PWSH" ] || return 1
  local wav
  case "$mode" in
    stop)   wav="$WIN_STOP" ;;
    notify) wav="$WIN_NOTIFY" ;;
  esac
  "$PWSH" -NoProfile -Command "(New-Object Media.SoundPlayer '$wav').PlaySync()" 2>/dev/null
}

play_bell() {
  case "$mode" in
    stop)
      printf '\a' >&2
      ;;
    notify)
      for _ in 1 2 3; do
        printf '\a' >&2
        sleep 0.25
      done
      ;;
  esac
}

play_paplay || play_powershell || play_bell
exit 0
