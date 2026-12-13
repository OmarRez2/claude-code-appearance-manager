#!/bin/sh
set -eu
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
command -v node >/dev/null || { echo "Install Node.js 22 or newer from nodejs.org"; exit 1; }
[ "$#" -gt 0 ] || set -- install
exec node "$(dirname "$0")/setup.js" "$@"
