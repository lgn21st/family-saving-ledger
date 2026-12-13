#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
label=local.homebank.spy-observer
domain=gui/$(id -u)
agent="$HOME/Library/LaunchAgents/$label.plist"
case "${1:-}" in
  status) launchctl print "$domain/$label" ;;
  stop)
    mv "$agent" "$agent.disabled"
    launchctl bootout "$domain/$label"
    ;;
  start)
    [[ $# == 2 ]] || { echo "需要 ISO 截止时间" >&2; exit 1; }
    node=$(command -v node)
    "$node" -e 'if (!(Date.parse(process.argv[1]) > Date.now())) throw Error("需要未来的截止时间")' "$2"
    if launchctl print "$domain/$label" >/dev/null 2>&1; then
      echo "观察任务已安装，请先检查 status" >&2
      exit 1
    fi
    mkdir -p "$HOME/Library/LaunchAgents" .local-spy
    target=$agent
    agent=$(mktemp "$PWD/.local-spy/observer.XXXXXX")
    plutil -create xml1 "$agent"
    plutil -insert Label -string "$label" "$agent"
    plutil -insert WorkingDirectory -string "$PWD" "$agent"
    plutil -insert RunAtLoad -bool true "$agent"
    plutil -insert StandardErrorPath -string "$PWD/.local-spy/agent.err" "$agent"
    plutil -insert ProgramArguments -json '[]' "$agent"
    for arg in "$node" scripts/observe-spy.mjs record "$2"; do
      plutil -insert ProgramArguments -string "$arg" -append "$agent"
    done
    plutil -insert StartCalendarInterval -json '[{"Minute":0},{"Minute":15},{"Minute":30},{"Minute":45}]' "$agent"
    plutil -lint "$agent"
    mv "$agent" "$target"
    launchctl bootstrap "$domain" "$target"
    ;;
  *) echo "用法：$0 start ISO截止时间 | status | stop" >&2; exit 1 ;;
esac
