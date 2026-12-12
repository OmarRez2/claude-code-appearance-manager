#!/bin/sh
set -eu
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
command -v node >/dev/null || { echo "Install Node.js 22 or newer from nodejs.org"; exit 1; }
exec node "$(dirname "$0")/setup.js" "${1:-install}"
