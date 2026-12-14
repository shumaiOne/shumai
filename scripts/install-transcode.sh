#!/bin/sh
set -eu

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

missing_packages() {
  if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then echo ffmpeg; fi
  if ! command -v magick >/dev/null && ! (command -v convert >/dev/null && command -v identify >/dev/null); then echo imagemagick; fi
  if [ "$platform" = darwin ]; then
    command -v pdftoppm >/dev/null || echo poppler
    command -v dcraw_emu >/dev/null || echo libraw
    command -v exiftool >/dev/null || echo exiftool
  else
    command -v pdftoppm >/dev/null || echo poppler-utils
    command -v dcraw_emu >/dev/null || echo libraw-bin
    command -v exiftool >/dev/null || echo libimage-exiftool-perl
  fi
  return 0
}

dependencies() {
  packages=$(missing_packages)
  if [ -n "$packages" ]; then
    # Package names come exclusively from missing_packages.
    if [ "$platform" = darwin ]; then
      command -v brew >/dev/null || fail "Install Homebrew first or provide these utilities: $packages"
      brew install $packages </dev/null
    elif command -v apt-get >/dev/null; then
      elevate=''
      if [ "$(id -u)" != 0 ]; then
        command -v sudo >/dev/null || fail "Install these packages first: $packages"
        elevate=sudo
      fi
      $elevate apt-get update </dev/null
      $elevate apt-get install -y $packages </dev/null
    else
      fail "Install the local equivalents of these Debian packages first: $packages"
    fi
    remaining=$(missing_packages)
    [ -z "$remaining" ] || fail "Still missing utilities from: $remaining"
  fi
  if [ "$platform" = darwin ]; then
    if ffmpeg -nostdin -v error -f lavfi -i color=size=1280x720:duration=1 -c:v h264_videotoolbox -allow_sw 0 -f null - 2>/dev/null; then
      echo 'VideoToolbox H.264 hardware encoding works. Select Auto Detect in Shumai.'
    else
      echo 'Warning: VideoToolbox H.264 test failed. Check FFmpeg and hardware availability.' >&2
    fi
  fi
}

service_setup() {
  [ "$platform" = darwin ] || return 0
  [ "$service" != no ] || return 0
  if [ "$service" = ask ]; then
    if ( : </dev/tty ) 2>/dev/null; then
      printf 'Start at login and restart after crashes in %s? [Y/n] ' "$PWD" >/dev/tty
      read -r answer </dev/tty || return 0
      case "$answer" in ''|y|Y|yes|YES) ;; *) return 0 ;; esac
    else
      return 0
    fi
  fi
  [ -f .env ] && grep -q '^DATABASE_URL=.' .env || fail 'Create .env with DATABASE_URL in the deployment directory first'
  label=one.shumai.transcode
  domain="gui/$(id -u)"
  mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  plist="$HOME/Library/LaunchAgents/$label.plist"
  log="$HOME/Library/Logs/$label.log"
  file="$temporary/agent.plist"
  plutil -create xml1 "$file"
  plutil -insert Label -string "$label" "$file"
  plutil -insert ProgramArguments -array "$file"
  plutil -insert ProgramArguments.0 -string "$destination" "$file"
  plutil -insert WorkingDirectory -string "$PWD" "$file"
  plutil -insert EnvironmentVariables -dictionary "$file"
  plutil -insert EnvironmentVariables.PATH -string "$PATH" "$file"
  plutil -insert RunAtLoad -bool true "$file"
  plutil -insert KeepAlive -bool true "$file"
  plutil -insert StandardOutPath -string "$log" "$file"
  plutil -insert StandardErrorPath -string "$log" "$file"
  plutil -lint "$file"
  if launchctl print "$domain/$label" >/dev/null 2>&1; then
    launchctl bootout "$domain/$label"
  fi
  install -m 600 "$file" "$plist"
  launchctl bootstrap "$domain" "$plist"
  echo "Registered $label. Logs: $log"
}

main() {
  service=ask
  version='__SHUMAI_CLI_VERSION__'
  install_dir="${HOME:?HOME must be set}/.local/bin"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --service) service=yes; shift ;;
      --no-service) service=no; shift ;;
      --version|--install-dir)
        [ "$#" -ge 2 ] && [ -n "$2" ] || fail "$1 requires a value"
        case "$1" in --version) version=${2#v} ;; --install-dir) install_dir=$2 ;; esac
        shift 2 ;;
      --help|-h)
        printf 'Usage: install-transcode.sh [--service|--no-service] [--version X.Y.Z] [--install-dir DIRECTORY]\n'
        return ;;
      *) fail "Unknown option: $1" ;;
    esac
  done
  printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?$' || fail 'Use a release installer or pass --version X.Y.Z'
  case "$install_dir" in /*) ;; *) fail '--install-dir must be an absolute path' ;; esac

  case "$(uname -s)" in
    Darwin) platform=darwin ;;
    Linux)
      platform=linux
      if ldd --version 2>&1 | grep -qi musl; then fail 'Linux musl/Alpine is not supported; use the npm package instead'; fi ;;
    *) fail 'Supported systems are macOS and Linux with glibc' ;;
  esac
  if [ "$service" = yes ] && [ "$platform" != darwin ]; then fail '--service requires macOS'; fi
  machine=$(uname -m)
  if [ "$platform" = darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then machine=arm64; fi
  case "$machine" in
    arm64|aarch64) arch=arm64 ;;
    x86_64|amd64) arch=x64 ;;
    *) fail "Unsupported CPU architecture: $machine" ;;
  esac

  command -v tar >/dev/null 2>&1 || fail 'tar is required'
  if command -v curl >/dev/null 2>&1; then downloader=curl
  elif command -v wget >/dev/null 2>&1; then downloader=wget
  else fail 'curl or wget is required'; fi
  if command -v sha256sum >/dev/null 2>&1; then hasher=sha256sum
  elif command -v shasum >/dev/null 2>&1; then hasher=shasum
  else fail 'sha256sum or shasum is required'; fi

  destination="$install_dir/shumai-transcode"
  marker="$install_dir/.shumai-transcode-install"
  if [ -e "$destination" ] || [ -L "$destination" ]; then
    [ ! -L "$destination" ] && [ -f "$marker" ] && [ "$(cat "$marker")" = shumai-transcode ] || fail "Refusing to replace an unmanaged installation at $destination; choose --install-dir"
  fi

  temporary=$(mktemp -d "${TMPDIR:-/tmp}/shumai-install.XXXXXX")
  staged=''
  trap 'rm -rf "$temporary"; if [ -n "$staged" ]; then rm -f "$staged"; fi' 0
  trap 'exit 1' HUP INT TERM
  archive="shumai-transcode-v$version-$platform-$arch.tar.gz"
  base="${SHUMAI_TRANSCODE_RELEASE_BASE_URL:-https://github.com/shumaiOne/shumai/releases/download}/v$version"
  download() {
    if [ "$downloader" = curl ]; then curl -fsSL --retry 2 --connect-timeout 10 "$base/$1" -o "$2"
    else wget -q "$base/$1" -O "$2"; fi
  }
  download checksums.txt "$temporary/checksums.txt"
  expected=$(awk -v name="$archive" '$2 == name { print $1 }' "$temporary/checksums.txt")
  [ "${#expected}" -eq 64 ] || fail "Missing or ambiguous checksum for $archive"
  case "$expected" in *[!0-9a-f]*) fail 'Invalid SHA-256 checksum' ;; esac
  download "$archive" "$temporary/$archive"
  if [ "$hasher" = sha256sum ]; then actual=$(sha256sum "$temporary/$archive")
  else actual=$(shasum -a 256 "$temporary/$archive"); fi
  [ "${actual%% *}" = "$expected" ] || fail 'Download checksum does not match; existing installation preserved'

  tar -xzf "$temporary/$archive" -C "$temporary" shumai-transcode
  [ -f "$temporary/shumai-transcode" ] && [ ! -L "$temporary/shumai-transcode" ] || fail 'Archive does not contain the worker executable'
  chmod 755 "$temporary/shumai-transcode"
  [ "$(cd "$temporary" && ./shumai-transcode --version)" = "$version" ] || fail 'Downloaded worker version does not match'
  dependencies
  mkdir -p "$install_dir"
  staged=$(mktemp "$install_dir/.shumai-transcode.XXXXXX")
  cp "$temporary/shumai-transcode" "$staged"
  chmod 755 "$staged"
  printf 'shumai-transcode\n' > "$marker"
  mv -f "$staged" "$destination"
  staged=''
  printf 'Installed shumai-transcode %s to %s\n' "$version" "$destination"
  service_setup
  case ":${PATH:-}:" in
    *":$install_dir:"*) ;;
    *)
      escaped_install_dir=$(printf '%s' "$install_dir" | sed "s/'/'\\\\''/g")
      printf '\nTo use shumai-transcode in this terminal (Bash/Zsh), run:\n'
      printf "  export PATH='%s':\"\$PATH\"\n" "$escaped_install_dir"
      printf '\nFor future terminals, add that line to ~/.bashrc (Bash) or ~/.zshrc (Zsh).\n'
      printf 'For Bash login shells, use your existing login profile\n(e.g. ~/.bash_profile or ~/.profile).\n'
      printf 'Open a new terminal after saving. If already configured, skip this step.\n'
      ;;
  esac
  resolved=$(command -v shumai-transcode || true)
  if [ -n "$resolved" ] && [ "$resolved" != "$destination" ]; then
    printf 'Your PATH currently selects another installation: %s\n' "$resolved"
  fi
}

main "$@"
