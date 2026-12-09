#!/usr/bin/env bash
# 幂等安装：构建 TypeScript 并把 bidai 软链到 ~/.local/bin/bidai
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${BIN_DIR:-$HOME/.local/bin}"
mkdir -p "$BIN_DIR"

cd "$SRC_DIR"
if [ ! -d node_modules ]; then
  pnpm install --frozen-lockfile || pnpm install
fi
pnpm run build

chmod +x "$SRC_DIR/dist/src/cli.js"
ln -sfn "$SRC_DIR/dist/src/cli.js" "$BIN_DIR/bidai"

echo "已安装: $BIN_DIR/bidai -> $SRC_DIR/dist/src/cli.js"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "注意：$BIN_DIR 不在 PATH 里，请自行加入。" ;;
esac

echo
echo "自检："
"$BIN_DIR/bidai" --help >/dev/null && echo "  bidai --help  OK"
"$BIN_DIR/bidai" auth status || true
