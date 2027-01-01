#!/bin/sh
# Installs Callback, or updates it if it is already here:
#   curl -fsSL https://raw.githubusercontent.com/getcallback/callback/main/install.sh | sh
#   1. Asks once, for all that is missing here: git, Node.js, Claude Code, the app, and starting when you log in.
#   2. Gets the newest release with git, into ~/callback (or the folder in CALLBACK_DIR).
#   3. Runs setup.mjs, which does the rest. One download goes outside that folder without asking: the Chromium
#      browser, into the folder Playwright shares between programs.
#
# To remove it: sh ~/callback/install.sh --uninstall
set -eu

REPO=getcallback/callback
# 24 gets security fixes until 2028, and unlike 26 it runs on a plain Ubuntu or Debian (26 needs libatomic).
NODE_FROM=https://nodejs.org/dist/latest-v24.x

stop() { printf '\n%s\n' "$1" >&2; exit 1; }
terminal() { (: < /dev/tty) 2> /dev/null; }

# One question for all that is missing, asked through the terminal, because this script may itself be arriving on standard input. A no to one thing is a no to nothing else, and a word that is not yes means that they do not want Callback.
names='' things='' no='' at=0
needs() { at=$((at + 1)) names="$names $1" things="$things  $at  $2
"; }
ask() {
  case "$names, $ARGS " in ,* | *" --yes "*) return ;; esac
  terminal || { no=$names; return; }
  printf '\n%s\n\n%s\nPress Return for all of it. To leave something out, type its number first. To stop here, type n: ' "$1" "$things" > /dev/tty
  read -r answer < /dev/tty || answer=n
  case $answer in [Yy]*) answer='' ;; *[A-Za-z]*) stop "I stopped, and nothing was installed. If you change your mind, run the same line again." ;; esac
  at=0 CALLBACK_SAID=''
  for name in $names; do at=$((at + 1))
    case " $answer " in *[!0-9]$at[!0-9]*) no="$no $name" CALLBACK_SAID="$CALLBACK_SAID $name:no" ;; *) CALLBACK_SAID="$CALLBACK_SAID $name:yes" ;; esac
  done
  export CALLBACK_SAID # so that setup.mjs does not ask again
}
yes_to() { case " $no " in *" $1 "*) return 1 ;; esac; }

is_callback() { [ -f "$1/setup.mjs" ] && [ -f "$1/agent/work.mjs" ]; }
new_enough() { "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit((a === 22 && b >= 19) || (a === 23 && b >= 4) || a > 23 ? 0 : 1)' 2> /dev/null; }

# Until Apple's tools are there, running git only opens Apple's own dialog. Every Mac has a /usr/bin/git for that.
apple_git() { tools=$(xcode-select -p 2> /dev/null) && [ -x "$tools/usr/bin/git" ]; }

# Apple's window is a program of its own, which runs until all is there or until they close it. Without it nothing comes, so I count how long it has been gone.
get_apple_tools() {
  if apple_git; then return; fi
  xcode-select --install 2> /dev/null || true
  echo "Press Install in the window that just opened. I will go on by myself when it is done."
  gone=0
  until apple_git; do
    sleep 5; gone=$((gone + 1))
    if pgrep -f 'Install Command Line Developer Tools' > /dev/null; then gone=0; fi
    [ $gone != 12 ] || echo "Apple's window is closed, and its tools are not here yet. Press Return, and I open it again."
    [ $gone -lt 360 ] || stop "Apple's tools did not come, so I stopped. Nothing is installed yet. Get them with: xcode-select --install
When Apple's window says that they are installed, run the same line again."
    if [ $gone -ge 12 ] && terminal && read -r -t 1 answer < /dev/tty 2> /dev/null; then gone=0; xcode-select --install 2> /dev/null || true; fi
  done
}

get_git() {
  if [ "$OS" = darwin ]; then
    apple_git || yes_to git || stop "Callback cannot do without git. Get Apple's command line tools with: xcode-select --install
Then run the same line again."
    get_apple_tools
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
  get_node 2> /dev/null || echo "I could not get the newer Node.js, so I use the one that is here."
}

get_node() (
  case $(uname -m) in
    arm64 | aarch64) kind=arm64 ;;
    x86_64 | amd64) kind=x64 ;;
    *) stop "nodejs.org has no Node.js for this kind of computer ($(uname -m)). Install Node.js 22.19 or later yourself, then run the same line again." ;;
  esac
  yes_to node || stop "Callback cannot do without Node.js 22.19 or later. Install it from https://nodejs.org, then run the same line again."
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
  DIR=${DIR%/}
  case $DIR in "$HOME"/*) SHOWN="~${DIR#"$HOME"}" ;; *) SHOWN=$DIR ;; esac
  if is_callback "$here"; then DIR=$here SHOWN=$here; fi
  if ! is_callback "$DIR" && [ -e "$DIR" ] && [ -n "$(ls -A "$DIR")" ]; then
    stop "$SHOWN already has something else in it, so I left it alone. To put Callback somewhere else, end the line with: | CALLBACK_DIR=~/somewhere sh"
  fi

  # Playwright has no browser for an older macOS, so there would be no PDF of any CV.
  if [ "$OS" = darwin ] && ! is_callback "$DIR" && mac=$(sw_vers -productVersion 2> /dev/null) && [ "${mac%%.*}" -lt 14 ]; then
    stop "This Mac has macOS $mac, and Callback needs 14 or newer: the browser that makes your PDFs does not run here. I installed nothing. In System Settings, General, Software Update you can see whether this Mac can get a newer one."
  fi

  # What is here already is not on the list. The last three are for setup.mjs, which looks closer, and asks by itself for what I do not know here.
  words="Callback needs these, and I cannot find them here. May I add them?"
  if [ "$OS" = darwin ] && ! apple_git; then needs git "Apple's command line tools, up to 1 GB, from Apple. Git is in them. They take the longest."; fi
  node=$(command -v node || true)
  if [ -z "$node" ] || ! new_enough "$node" || ! command -v npm > /dev/null; then
    node=$DIR/.callback/node/bin/node
    new_enough "$node" || needs node "Node.js, about $([ $PACK = xz ] && echo 30 || echo 60) MB, from nodejs.org. It stays inside $SHOWN."
  fi
  if [ "$OS" = darwin ] && ! is_callback "$DIR"; then
    words="Callback goes into $SHOWN. It downloads about $([ -d '/Applications/Google Chrome.app' ] && echo 300 || echo 500) MB and takes a few minutes, and what is on this list comes on top. May I add it too?"
    (PATH=$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin; command -v claude) > /dev/null || needs claude "Claude Code, about 340 MB, from Anthropic. I think with it. It may replace a copy that npm installed."
    [ -e "$HOME/Applications/Callback.app" ] || needs app "Callback beside your other apps, in a window of its own."
    [ -e "$HOME/Library/LaunchAgents/app.callback.web.plist" ] || needs start "Callback starts when you log in. Without this, you start it by hand."
  fi
  ask "$words"

  get_git
  if is_callback "$DIR"; then
    [ "$DIR" = "$here" ] || { tie_histories; set -- --update "$@"; }
  else
    echo "Getting Callback into $SHOWN, about 25 MB"
    # Beside it, and moved once it is whole: what a power cut leaves is then begun again, and never taken for Callback or for something of theirs.
    # An empty folder makes room for it. One that cannot, such as a disk or a link to another folder, is filled as it is.
    # So is the one this runs in: without it, git does not know where it is.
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

  if [ "$node" = "$DIR/.callback/node/bin/node" ]; then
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
