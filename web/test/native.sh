#!/bin/sh
# Native arm: stages scripts/web_parity as a workspace member and runs it in
# <dir>, which must hold voice.f32 and music.f32. Usage: native.sh <dir>
set -eu
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(CDPATH='' cd -- "$1" && pwd)
compiler=${HIRSEL:-hirsel}
ws="$dir/ws"
rm -rf "$ws"
mkdir -p "$ws/runner"
cp "$repo"/*.hirsel "$ws/"
cp -R "$repo/native" "$repo/opus_dnn" "$repo/opus_vectors" "$ws/"
cp "$repo/scripts/web_parity/hirsel.hdata" "$repo/scripts/web_parity/main.hirsel" "$ws/runner/"
sed 's/"opus_dnn"/"opus_dnn", "runner"/' "$repo/hirsel.hdata" > "$ws/hirsel.hdata"
"$compiler" lock "$ws" >/dev/null
(cd "$dir" && "$compiler" run "$ws/runner" --frozen)
rm -rf "$ws"
