#!/bin/sh
# Decodes all 12 official RFC 8251 test vectors (mono + stereo = 24 streams)
# through hirsel.ai/opus_native's Decoder and verifies every output against
# Xiph's reference opus_compare quality bound (Q >= 0%).
set -eu
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
work=${1:-$(mktemp -d "${TMPDIR:-/tmp}/opus-rfc8251.XXXXXX")}
mkdir -p "$work"
work=$(CDPATH='' cd -- "$work" && pwd)
compiler=${HIRSEL:-hirsel}

expected_sha=6b26a22f9ba87b2b836906a9bb7afec5f8e54d49553b1200382520ee6fedfa55
if [ -d "${OPUS_RFC8251_DIR:-}" ]; then
    vec_dir=$OPUS_RFC8251_DIR
elif [ -d /tmp/ref-opus/opus_newvectors ]; then
    vec_dir=/tmp/ref-opus/opus_newvectors
else
    tarball="$work/opus_testvectors-rfc8251.tar.gz"
    if [ ! -f "$tarball" ]; then
        curl --fail --silent --show-error --location \
            https://downloads.xiph.org/releases/opus/opus_testvectors-rfc8251.tar.gz \
            -o "$tarball.part"
        mv "$tarball.part" "$tarball"
    fi
    if command -v sha256sum >/dev/null 2>&1; then
        printf '%s  %s\n' "$expected_sha" "$tarball" | sha256sum --check --strict -
    else
        printf '%s  %s\n' "$expected_sha" "$tarball" | shasum -a 256 -c -
    fi
    tar -xzf "$tarball" -C "$work"
    vec_dir="$work/opus_newvectors"
fi

cc_bin=${CC:-cc}
compare="$work/opus_compare"
"$cc_bin" -O2 "$repo/scripts/opus_compare.c" -lm -o "$compare"

stage="$work/stage"
rm -rf "$stage"
mkdir -p "$stage"
cp "$vec_dir"/testvector*.bit "$stage/"

ws="$work/ws"
rm -rf "$ws"
mkdir -p "$ws/opus_native" "$ws/runner"
cp "$repo/hirsel.hcfg" "$repo/opus_native.hirsel" "$repo/native.hirsel" \
    "$repo/tests.hirsel" "$repo/tests_vectors.hirsel" "$ws/opus_native/"
cp -R "$repo/native" "$ws/opus_native/native"
cp "$repo/scripts/rfc8251_decode/hirsel.hcfg" "$repo/scripts/rfc8251_decode/main.hirsel" "$ws/runner/"
printf 'pkg_v1.Workspace(members: ["opus_native", "runner"])\n' > "$ws/hirsel.hcfg"

"$compiler" lock "$ws" >/dev/null
"$compiler" run "$ws/runner" --frozen \
    --grant Foreign=hirsel.ai/opus_native@1/opus_native/Opus \
    --dir "$stage" \
    --grant Stdout

min_q=100.0
for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
    for mode in stereo mono; do
        pcm="$stage/decoded_${n}_${mode}.pcm"
        flag=""
        if [ "$mode" = stereo ]; then
            flag="-s"
        fi
        passed=0
        best_line=""
        for ref in "$vec_dir/testvector${n}.dec" "$vec_dir/testvector${n}m.dec"; do
            [ -f "$ref" ] || continue
            # shellcheck disable=SC2086
            if out=$("$compare" $flag "$ref" "$pcm" 2>&1); then
                passed=1
                best_line=$(printf '%s\n' "$out" | grep 'Opus quality metric' || true)
                break
            fi
        done
        if [ "$passed" -ne 1 ]; then
            echo "FAIL: testvector${n} ($mode) failed opus_compare quality bound" >&2
            exit 1
        fi
        printf 'PASS testvector%s (%-6s): %s\n' "$n" "$mode" "$best_line"
    done
done
echo "All 24 RFC 8251 vector checks (12 stereo + 12 mono) passed opus_compare."
