#!/usr/bin/env bash
# eval.sh CARRIL ETIQUETA prompt.md  -> Codex evalúa solo con la GUI; informe en reports/ETIQUETA.md
H=$(cd "$(dirname "$0")" && pwd); E=${ROWLY_EVAL:-$HOME/rowly-eval}; mkdir -p $E/empty $E/reports; P=$(realpath $3)
cat $H/base.md $P | timeout 2400 codex exec --skip-git-repo-check -C $E/empty -s read-only --disable shell_tool --disable unified_exec \
  -c "mcp_servers.gui.command=\"$(command -v node)\"" -c "mcp_servers.gui.args=[\"$H/gui-mcp.mjs\",\"$1\",\"$2\"]" \
  -c 'mcp_servers.gui.default_tools_approval_mode="approve"' -c 'model_reasoning_effort="medium"' \
  -o $E/reports/$2.md - > $E/reports/$2.log 2>&1
echo "exit $? $2"; tail -c 600 $E/reports/$2.md
