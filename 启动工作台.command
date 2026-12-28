#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/usr/local/go/bin"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo '请先安装 Node.js 24 和 npm，再双击启动工作台。'
  exit 1
fi
exec node scripts/studio.mjs open
