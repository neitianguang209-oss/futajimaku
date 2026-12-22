#!/bin/bash
# クラウドの Mac で、project.yml から Xcode のプロジェクトを作る。道具は決まった版の完成品を使う(中身が変わっていたら止まる)
set -e
cd "$(dirname "$0")"
T="${RUNNER_TEMP:-/tmp}"
curl -sSfLo "$T/xcodegen.zip" https://github.com/yonaskolb/XcodeGen/releases/download/2.49.1/xcodegen.zip
echo "85a9fc411a8d0c1679093b9cd56f6cc4d6b360758eb8a0819cc730e10730f63b  $T/xcodegen.zip" | shasum -a 256 -c - > /dev/null
unzip -qo "$T/xcodegen.zip" -d "$T"
"$T/xcodegen/bin/xcodegen" generate
