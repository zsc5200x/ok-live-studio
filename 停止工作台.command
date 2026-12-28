#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/usr/local/go/bin"
if ! command -v node >/dev/null; then
  echo '未找到 Node.js，请确认工作台的运行环境。'
  exit 1
fi
exec node scripts/studio.mjs stop
