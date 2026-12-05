#!/bin/sh
# Browser RFC 8251 job: decodes the 12 pinned RFC 8251 vectors natively
# (scripts/test-rfc8251.sh, which also scores them with opus_compare), then in
# each browser through web/opus.js, requiring byte equality with the native
# PCM and opus_compare on every stream.
# Usage: browser.sh [work dir]. Needs hirsel, cc, node >= 22 and
# `npm ci` in web/test. $OPUS_BROWSERS picks browsers (default chromium,firefox);
# $CHROME / $FIREFOX use local binaries instead of Playwright's.
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH='' cd -- "$here/../.." && pwd)
work=${1:-$(mktemp -d "${TMPDIR:-/tmp}/opus-browser.XXXXXX")}
mkdir -p "$work"
work=$(CDPATH='' cd -- "$work" && pwd)
"$repo/scripts/test-rfc8251.sh" "$work"
if [ -d "${OPUS_RFC8251_DIR:-}" ]; then
    vec_dir=$OPUS_RFC8251_DIR
elif [ -d /tmp/ref-opus/opus_newvectors ]; then
    vec_dir=/tmp/ref-opus/opus_newvectors
else
    vec_dir=$work/opus_newvectors
fi
node "$here/rfc8251.mjs" "$work/stage" "$vec_dir" "$work/opus_compare"
