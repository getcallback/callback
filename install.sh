#!/bin/sh
# Installs Callback, or updates it if it is already here:
#
#   curl -fsSL https://raw.githubusercontent.com/getcallback/callback/main/install.sh | sh
#
#   1. Gets the newest release with git, into ~/callback (or the folder in CALLBACK_DIR).
#   2. Finds Node.js. If there is none, asks to download it from nodejs.org and keeps it inside that folder.
#   3. Runs setup.mjs, which does the rest. One download goes outside that folder without asking: the Chromium
#      browser, into the folder Playwright shares between programs. It asks before it changes anything else.
#
# To remove it: sh ~/callback/install.sh --uninstall
set -eu

REPO=getcallback/callback
# 24 gets security fixes until 2028, and unlike 26 it runs on a plain Ubuntu or Debian (26 needs libatomic).
NODE_FROM=https://nodejs.org/dist/latest-v24.x

stop() { printf '\n%s\n' "$1" >&2; exit 1; }
terminal() { (: < /dev/tty) 2> /dev/null; }

# Asked and answered through the terminal, because this script may itself be arriving on standard input.
may_i() {
  case " $ARGS " in *" --yes "*) return 0 ;; esac
  terminal || return 1
  printf '%s [Y/n] ' "$1" > /dev/tty
  read -r answer < /dev/tty
  case $answer in [Nn]*) return 1 ;; esac
}

is_callback() { [ -f "$1/setup.mjs" ] && [ -f "$1/agent/work.mjs" ]; }
new_enough() { "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit((a === 22 && b >= 19) || (a === 23 && b >= 4) || a > 23 ? 0 : 1)' 2> /dev/null; }

get_git() {
  if [ "$OS" = darwin ]; then
    # Until Apple's tools are there, running git only opens Apple's own dialog. Every Mac has a /usr/bin/git for that.
    apple_git() { tools=$(xcode-select -p 2> /dev/null) && [ -x "$tools/usr/bin/git" ]; }
    if apple_git; then return; fi
    may_i "Callback needs git, which comes with Apple's command line tools. May I ask macOS to install them? It is a big download, and can take longer than all the rest." ||
      stop "Install them with: xcode-select --install
Then run the same line again."
    xcode-select --install 2> /dev/null || true
    echo "Press Install in the window that just opened. I will go on by myself when it is done."
    until apple_git; do sleep 5; done
  fi
  if command -v git > /dev/null; then return; fi
  # The first of these that is here is how this computer installs a program.
  for how in "apt install" "dnf install" "pacman -S" "zypper install" ""; do
    if command -v "${how%% *}" > /dev/null 2>&1; then break; fi
  done
  [ -n "$how" ] || stop "Callback needs git, and I do not know how this computer installs programs. Install git, then run the same line again."
  stop "Callback needs git. Install it with: sudo $how git
Then run the same line again."
}

# The public history can be replaced. setup.mjs knows what to do then, but the ones from before 25 December 2026 stop
# there for good. For those, the new history is tied to the version that is here, and is an ordinary update again. Only
# for Callback's own address, and only when the person here committed nothing of their own.
tie_histories() {
  if grep -q -- --fork-point "$DIR/setup.mjs"; then return; fi
  its() { git -C "$DIR" "$@" 2> /dev/null; }
  [ "$(its config --get remote.origin.url)" = "https://github.com/$REPO.git" ] && its fetch --quiet || return 0
  old=$(its rev-parse HEAD) && new=$(its rev-parse '@{upstream}') || return 0
  if its merge-base --is-ancestor "$old" "$new" || [ "$(its merge-base --fork-point '@{upstream}' HEAD)" != "$old" ]; then return; fi
  its replace --force --graft "$new" "$old" || true
}

# The line of the newest Node.js for this computer: its checksum, and the name of its file.
newest_node() { curl -fsSL "$NODE_FROM/SHASUMS256.txt" | grep -- "-$OS-$1.tar.$PACK\$"; }

# The Node.js I downloaded gets no security fixes by itself. Without an answer, or when anything goes wrong, the one that is here goes on.
renew_node() {
  case " $* " in *" --update "*) ;; *) return 0 ;; esac
  newest=$(newest_node "$("$node" -p process.arch)" 2> /dev/null) || return 0
  case $newest in *"-$("$node" -p process.version)-"*) return 0 ;; esac
  ARGS=--yes get_node 2> /dev/null || echo "I could not get the newer Node.js, so I use the one that is here."
}

get_node() (
  case $(uname -m) in
    arm64 | aarch64) kind=arm64 ;;
    x86_64 | amd64) kind=x64 ;;
    *) stop "nodejs.org has no Node.js for this kind of computer ($(uname -m)). Install Node.js 22.19 or later yourself, then run the same line again." ;;
  esac
  may_i "Callback needs Node.js 22.19 or later, and I cannot find it here. May I download it from nodejs.org? It is about $([ $PACK = xz ] && echo 30 || echo 60) MB and stays inside $SHOWN." ||
    stop "Install Node.js from https://nodejs.org, then run the same line again."
  echo "Downloading Node.js"
  new=$DIR/.callback/node.new
  rm -rf "$new"
  mkdir -p "$new"
  line=$(newest_node $kind) || stop "I could not reach nodejs.org. Check your connection, then run the same line again."
  file=${line##* }
  curl "$LOUD" "$NODE_FROM/$file" -o "$new/$file" || stop "The Node.js download broke off. Run the same line again."
  if command -v sha256sum > /dev/null; then check=sha256sum; else check="shasum -a 256"; fi
  (cd "$new" && echo "$line" | $check -c -) > /dev/null 2>&1 || stop "The Node.js download does not match the checksum nodejs.org publishes, so I did not use it. Run the same line again."
  tar -xf "$new/$file" -C "$new" --strip-components 1
  rm "$new/$file"
  new_enough "$new/bin/node" || stop "The Node.js from nodejs.org does not run on this computer. Install Node.js 22.19 or later yourself, then run the same line again."
  rm -rf "$DIR/.callback/node"
  mv "$new" "$DIR/.callback/node"
)

main() {
  ARGS=$*
  case $(uname -s) in
    Darwin) OS=darwin ;;
    Linux) OS=linux ;;
    *) stop "This line is for a Mac and Linux. On Windows, open PowerShell from the Start menu and paste this one:
irm https://raw.githubusercontent.com/$REPO/main/install.ps1 | iex" ;;
  esac

  # The smaller of the two packages of Node.js, where it can be unpacked. A long download shows how far it is.
  if [ "$OS" = darwin ] || command -v xz > /dev/null; then PACK=xz; else PACK=gz; fi
  if [ -t 2 ]; then LOUD=-fL#; else LOUD=-fsSL; fi

  [ "$(id -u)" != 0 ] || [ -z "${SUDO_USER:-}" ] || stop "Callback goes into your own folder, so it does not need sudo. Run the same line without it."

  here='' DIR=$HOME/callback
  # Pasted, this script has no file, and $0 is only the name of the shell. In Callback's folder, that is then the one to update.
  if [ -f "$0" ]; then here=$(cd "$(dirname "$0")" && pwd); elif is_callback .; then DIR=$PWD; fi
  DIR=${CALLBACK_DIR:-$DIR}
  case $DIR in /*) ;; *) DIR=$PWD/$DIR ;; esac
  case $DIR in "$HOME"/*) SHOWN="~${DIR#"$HOME"}" ;; *) SHOWN=$DIR ;; esac
  get_git
  if is_callback "$here"; then
    DIR=$here SHOWN=$here
  elif is_callback "$DIR"; then
    tie_histories
    set -- --update "$@"
  elif [ -e "$DIR" ] && [ -n "$(ls -A "$DIR")" ]; then
    stop "$SHOWN already has something else in it, so I left it alone. To put Callback somewhere else, end the line with: | CALLBACK_DIR=~/somewhere sh"
  else
    echo "Getting Callback into $SHOWN, about 25 MB"
    # Beside it, and moved once it is whole: what a power cut leaves is then begun again, and never taken for Callback or for something of theirs.
    # An empty folder makes room for it. One that cannot, such as a disk or a link to another folder, is filled as it is.
    # So is the one this runs in: without it, git does not know where it is.
    DIR=${DIR%/}
    new=$DIR.callback-unfinished
    rm -rf "$new"
    [ ! -e "$DIR" ] || { [ ! "$DIR" -ef . ] && rmdir "$DIR" 2> /dev/null; } || new=$DIR
    mkdir -p "$new" 2> /dev/null && [ -w "$new" ] || stop "This computer does not let me write in $(dirname "$SHOWN"). To put Callback somewhere else, end the line with: | CALLBACK_DIR=~/somewhere sh"
    git clone --quiet --single-branch --no-checkout "https://github.com/$REPO.git" "$new" || {
      [ "$new" = "$DIR" ] || rm -rf "$new"
      stop "I could not download Callback. Check your connection and the room on the disk, then run the same line again."
    }
    # The newest release: what reached main after it is not released yet. The whole history comes along, so an update can tell which release goes on from which.
    release=$(git -C "$new" tag --list --sort=-v:refname 'v[0-9]*' | grep -E '^v[0-9]+(\.[0-9]+)*$' | head -n 1)
    [ -n "$release" ] && git -C "$new" reset --quiet --hard "$release" || { rm -rf "$new"; stop "I found no release of Callback to install, so I left nothing in $SHOWN. Run the same line again later."; }
    [ "$new" = "$DIR" ] || mv "$new" "$DIR"
  fi

  node=$(command -v node || true)
  if [ -z "$node" ] || ! new_enough "$node" || ! command -v npm > /dev/null; then
    node=$DIR/.callback/node/bin/node
    if new_enough "$node"; then renew_node "$@"; else get_node; fi
  fi
  cd "$DIR"
  # Git that was cut off between two versions can leave setup.mjs without a file it starts with. With those back, it does the rest.
  for file in $(sed -n "s|^import .* from '\./\(.*\)';\$|\1|p" setup.mjs); do
    [ -f "$file" ] || git ls-files -d -z | git checkout-index -z --stdin
  done
  if terminal; then exec "$node" setup.mjs "$@" < /dev/tty; else exec "$node" setup.mjs "$@"; fi
}

# On the last line, so a download that breaks off halfway runs nothing.
main "$@"
