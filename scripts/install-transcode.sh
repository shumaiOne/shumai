#!/bin/sh
set -eu

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

missing_packages() {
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

# Use Docker's Jellyfin release, independent of the host's FFmpeg version.
install_ffmpeg() {
  ff_version=8.1.2-5
  case "$platform-$arch" in
    darwin-arm64) build=macarm64; digest=b2ac80bb184e9a2f3f7c236876b2f56a5639596a95b42f41ced34fab66ad720d ;;
    linux-arm64) build=linuxarm64; digest=1bd4fafaf4c309cad896d3479152c31d6b7604d4be8b8526882ea16cc6d5f589 ;;
    linux-x64) build=linux64; digest=1fd859927053c44a4f2dbf67ae8b9ba8d29fb3b8930df0dd57d91aa60589363d ;;
    *) fail "Unsupported Jellyfin build: $platform-$arch" ;;
  esac
  url="https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v$ff_version/jellyfin-ffmpeg_${ff_version}_portable_${build}-gpl.tar.xz"
  fetch_url "$url" "$temporary/ffmpeg.tar.xz"
  verify_hash "$temporary/ffmpeg.tar.xz" "$digest"
  tar -xJf "$temporary/ffmpeg.tar.xz" -C "$temporary" ffmpeg ffprobe
  chmod 755 "$temporary/ffmpeg" "$temporary/ffprobe"
  "$temporary/ffmpeg" -version >/dev/null
  "$temporary/ffprobe" -version >/dev/null
  echo "Verified Jellyfin FFmpeg and FFprobe $ff_version ($build)"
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
    if "$temporary/ffmpeg" -nostdin -v error -f lavfi -i color=size=1280x720:duration=1 -c:v h264_videotoolbox -allow_sw 0 -f null - 2>/dev/null; then
      echo 'VideoToolbox H.264 hardware encoding works. Select Auto Detect in Shumai.'
    else
      echo 'Warning: VideoToolbox H.264 test failed. Check FFmpeg and hardware availability.' >&2
    fi
  fi
}

choose_mode() {
  # The installer itself may be piped into sh, so read the terminal directly.
  mode=install
  ( : </dev/tty ) 2>/dev/null || return 0
  while :; do
    {
      echo 'How would you like to run shumai-transcode?'
      options=2/3/4
      if [ "$platform" = darwin ]; then
        echo '  1. macOS service (start now, at login and after crashes)'
        options=1/2/3/4
      fi
      echo '  2. Background daemon (no automatic startup)'
      echo '  3. Foreground (default, Ctrl+C to stop)'
      echo '  4. Install only'
      printf 'Select [%s] (default: 3): ' "$options"
    } >/dev/tty
    read -r answer </dev/tty || return 0
    case "$answer" in
      1) if [ "$platform" = darwin ]; then mode=service; return; fi ;;
      2) mode=daemon; return ;;
      3|'') mode=foreground; return ;;
      4) return ;;
    esac
    echo 'Choose one of the listed numbers.' >/dev/tty
  done
}

service_setup() {
  if [ -z "${DATABASE_URL:-}" ]; then
    [ -f .env ] && grep -q '^DATABASE_URL=.' .env || fail 'Set DATABASE_URL for the login service'
  fi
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
  if [ -n "${DATABASE_URL:-}" ]; then
    plutil -insert EnvironmentVariables.DATABASE_URL -string "$DATABASE_URL" "$file"
  fi
  if [ -n "${BETTER_AUTH_SECRET:-}" ]; then
    plutil -insert EnvironmentVariables.BETTER_AUTH_SECRET -string "$BETTER_AUTH_SECRET" "$file"
  fi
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
  mode=ask
  version='__SHUMAI_CLI_VERSION__'
  install_dir="${HOME:?HOME must be set}/.local/bin"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --service) mode=service; shift ;;
      --daemon) mode=daemon; shift ;;
      --foreground) mode=foreground; shift ;;
      --install-only|--no-service) mode=install; shift ;;
      --version|--install-dir)
        [ "$#" -ge 2 ] && [ -n "$2" ] || fail "$1 requires a value"
        case "$1" in --version) version=${2#v} ;; --install-dir) install_dir=$2 ;; esac
        shift 2 ;;
      --help|-h)
        printf 'Usage: install-transcode.sh [--service|--daemon|--foreground|--install-only|--no-service] [--version X.Y.Z] [--install-dir DIRECTORY]\n'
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
  if [ "$mode" = service ] && [ "$platform" != darwin ]; then fail '--service requires macOS'; fi
  machine=$(uname -m)
  if [ "$platform" = darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then machine=arm64; fi
  case "$machine" in
    arm64|aarch64) arch=arm64 ;;
    x86_64|amd64) arch=x64 ;;
    *) fail "Unsupported CPU architecture: $machine" ;;
  esac

  [ "$platform-$arch" != darwin-x64 ] || fail 'The native macOS transcoder requires Apple silicon'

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
  fetch_url() {
    if [ "$downloader" = curl ]; then curl -fsSL --retry 2 --connect-timeout 10 "$1" -o "$2"
    else wget -q "$1" -O "$2"; fi
  }
  verify_hash() {
    if [ "$hasher" = sha256sum ]; then actual=$(sha256sum "$1")
    else actual=$(shasum -a 256 "$1"); fi
    [ "${actual%% *}" = "$2" ] || fail 'Download checksum does not match; existing installation preserved'
  }
  workflow_run=''
  # WORKFLOW_ARTIFACTS
  if [ -n "$workflow_run" ]; then
    printf '%s\n' "$workflow_hashes" > "$temporary/checksums.txt"
  else
    fetch_url "$base/checksums.txt" "$temporary/checksums.txt"
  fi
  expected=$(awk -v name="$archive" '$2 == name { print $1 }' "$temporary/checksums.txt")
  [ "${#expected}" -eq 64 ] || fail "Missing or ambiguous checksum for $archive"
  case "$expected" in *[!0-9a-f]*) fail 'Invalid SHA-256 checksum' ;; esac
  if [ -n "$workflow_run" ]; then
    command -v gh >/dev/null 2>&1 || fail 'Install GitHub CLI and run gh auth login first'
    gh run download "$workflow_run" --repo "$workflow_repo" --name "transcode-$platform-$arch" --dir "$temporary" ||
      fail "Could not download from run $workflow_run. Check gh auth status and artifact expiration."
  else
    fetch_url "$base/$archive" "$temporary/$archive"
  fi
  verify_hash "$temporary/$archive" "$expected"

  tar -xzf "$temporary/$archive" -C "$temporary" shumai-transcode
  [ -f "$temporary/shumai-transcode" ] && [ ! -L "$temporary/shumai-transcode" ] || fail 'Archive does not contain the worker executable'
  chmod 755 "$temporary/shumai-transcode"
  [ "$(cd "$temporary" && ./shumai-transcode --version)" = "$version" ] || fail 'Downloaded worker version does not match'
  install_ffmpeg
  dependencies
  runtime="$install_dir/.shumai-transcode"
  [ ! -L "$runtime" ] || fail "Refusing to install into a symlink: $runtime"
  mkdir -p "$runtime"
  for tool in ffmpeg ffprobe shumai-transcode; do
    staged=$(mktemp "$runtime/.new.XXXXXX")
    cp "$temporary/$tool" "$staged"
    chmod 755 "$staged"
    mv -f "$staged" "$runtime/$tool"
  done
  # Scope PATH to the worker, including when started by launchd.
  staged=$(mktemp "$install_dir/.shumai-transcode.XXXXXX")
  cat > "$staged" <<'LAUNCHER'
#!/bin/sh
set -eu
runtime=$(CDPATH= cd -- "$(dirname "$0")/.shumai-transcode" && pwd)
export PATH="$runtime:$PATH"
exec "$runtime/shumai-transcode" "$@"
LAUNCHER
  chmod 755 "$staged"
  printf 'shumai-transcode\n' > "$marker"
  mv -f "$staged" "$destination"
  staged=''
  printf 'Installed shumai-transcode %s to %s\n' "$version" "$destination"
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
  if [ "$mode" = ask ]; then choose_mode; fi
  case "$mode" in
    service) service_setup ;;
    daemon) "$destination" -d ;;
    foreground)
      rm -rf "$temporary"
      trap - 0 HUP INT TERM
      exec "$destination" ;;
    install) echo "Installed only. Run $destination from your deployment directory to start." ;;
  esac
}

main "$@"
