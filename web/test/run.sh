#!/bin/sh
# Browser qualification for web/opus.js: native-vs-Chrome byte parity, host
# admission and discard, and the RFC 8251 vectors scored by opus_compare.
# Needs node >= 22, a Chrome binary ($CHROME), cc, and the RFC 8251 vectors
# ($OPUS_RFC8251_DIR, default /tmp/ref-opus/opus_newvectors).
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/opus-web.XXXXXX")
trap 'rm -rf "$work"' EXIT
node "$here/fixture.mjs" "$work"
"$here/native.sh" "$work"
node "$here/parity.mjs" "$work"
node "$here/rfc8251.mjs" "${OPUS_RFC8251_DIR:-/tmp/ref-opus/opus_newvectors}"
