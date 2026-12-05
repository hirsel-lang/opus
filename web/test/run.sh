#!/bin/sh
# Browser qualification for web/opus.js: native-vs-Chromium byte parity, host
# admission and discard (parity.mjs), then browser.sh, which decodes the RFC
# 8251 vectors natively and in each browser and requires byte equality plus
# opus_compare. Needs hirsel, node >= 22, `npm ci` in web/test and cc;
# $CHROME / $FIREFOX / $OPUS_BROWSERS / $OPUS_RFC8251_DIR as in browser.sh.
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/opus-web.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/parity"
node "$here/fixture.mjs" "$work/parity"
"$here/native.sh" "$work/parity"
node "$here/parity.mjs" "$work/parity"
"$here/browser.sh" "$work/rfc8251"
