#!/bin/sh
# Decodes all 12 official RFC 8251 test vectors (mono + stereo = 24 streams)
# through the decoders of hirsel.ai/opus_native and hirsel.ai/opus_dnn, and
# verifies every output against Xiph's reference opus_compare quality bound
# (Q >= 0%). Pass --hirsel first to run the native Hirsel profile alone.
set -eu
profile=contained
if [ "${1:-}" = --hirsel ]; then
    profile=hirsel
    shift
fi
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
work=${1:-$(mktemp -d "${TMPDIR:-/tmp}/opus-rfc8251.XXXXXX")}
mkdir -p "$work"
work=$(CDPATH='' cd -- "$work" && pwd)
compiler=${HIRSEL:-hirsel}

expected_sha=6b26a22f9ba87b2b836906a9bb7afec5f8e54d49553b1200382520ee6fedfa55
if [ "$profile" = contained ] && [ -d "${OPUS_RFC8251_DIR:-}" ]; then
    vec_dir=$OPUS_RFC8251_DIR
elif [ "$profile" = contained ] && [ -d /tmp/ref-opus/opus_newvectors ]; then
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

matched=0
unsupported=0
score() {
    package=$1
    stage=$2
    mode=$3
    flag=""
    if [ "$mode" = stereo ]; then
        flag="-s"
    fi
    for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
        pcm="$stage/decoded_${n}_${mode}.pcm"
        if [ "$package" = opus ] && [ -s "$stage/decoded_${n}_${mode}.unsupported" ]; then
            # Both reference alternatives contain interleaved stereo signed 16-bit PCM.
            read -r frames < "$stage/decoded_${n}_${mode}.unsupported"
            if [ "$((frames * 4))" -ne "$(wc -c < "$vec_dir/testvector${n}.dec")" ]; then
                echo "FAIL: testvector${n} ($mode) packet durations disagree with reference" >&2
                exit 1
            fi
            unsupported=$((unsupported + 1))
            continue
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
            echo "FAIL: $package testvector${n} ($mode) failed opus_compare quality bound" >&2
            exit 1
        fi
        matched=$((matched + 1))
        printf 'PASS %s testvector%s (%-6s): %s\n' "$package" "$n" "$mode" "$best_line"
    done
}

if [ "$profile" = hirsel ]; then
    stage=$(mktemp -d "$work/hirsel.XXXXXXXX")
    for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
        for suffix in .bit .dec m.dec; do
            file="$vec_dir/testvector$n$suffix"
            [ -s "$file" ] || { echo "Missing or empty $file" >&2; exit 1; }
        done
        cp "$vec_dir/testvector$n.bit" "$stage/"
    done
    mkdir -p "$stage/package"
    cp "$repo/opus/"*.hirsel "$repo/opus/hirsel.hdata" "$repo/opus/hirsel.lock" "$stage/package/"
    for member in rfc8251 check bench worker encode_check; do
        mkdir -p "$stage/package/$member"
        cp "$repo/opus/$member/"*.hirsel "$repo/opus/$member/hirsel.hdata" "$stage/package/$member/"
    done
    (cd "$stage/package" && "$compiler" build rfc8251 --frozen -o decode)
    (cd "$stage" && ./package/decode)
    score opus "$stage" mono
    score opus "$stage" stereo
    echo "hirsel.ai/opus attempted=24 passed=$matched unsupported=$unsupported"
    [ "$matched" -eq 24 ] || exit 2
    exit 0
fi

ws="$work/ws"
rm -rf "$ws"
mkdir -p "$ws"
cp "$repo/opus_native.hirsel" "$repo/native.hirsel" \
    "$repo/tests.hirsel" \
    "$repo/tests_standard.hirsel" "$ws/"
cp -R "$repo/native" "$ws/native"
cp -R "$repo/opus_dnn" "$repo/opus_vectors" "$ws/"
cp -R "$repo/scripts/rfc8251_decode" "$ws/runner"
cp -R "$repo/scripts/rfc8251_decode" "$ws/runner_dnn"
sed -i.bak 's/opus_native/opus_dnn/g; s/rfc8251_decode/rfc8251_decode_dnn/; s|path: ".."|path: "../opus_dnn"|; s/134217728/268435456/' \
    "$ws/runner_dnn/main.hirsel" "$ws/runner_dnn/hirsel.hdata"
rm "$ws"/runner_dnn/*.bak
sed 's/"opus_dnn"/"opus_dnn", "runner", "runner_dnn"/' "$repo/hirsel.hdata" > "$ws/hirsel.hdata"
(cd "$ws" && "$compiler" lock . >/dev/null &&
    "$compiler" build runner --frozen -o decode &&
    "$compiler" build runner_dnn --frozen -o decode_dnn)

decode() {
    rm -rf "$2"
    mkdir -p "$2"
    cp "$vec_dir"/testvector*.bit "$2/"
    (cd "$2" && "$ws/$1")
}
# The browser job reads the opus_native output in "$work/stage".
decode decode "$work/stage"
decode decode_dnn "$work/stage_dnn"

jobs=""
for mode in stereo mono; do
    score opus_native "$work/stage" "$mode" &
    jobs="$jobs $!"
    score opus_dnn "$work/stage_dnn" "$mode" &
    jobs="$jobs $!"
done
for job in $jobs; do
    wait "$job" || exit 1
done
echo "opus_native and opus_dnn each passed all 24 RFC 8251 vector checks (12 stereo + 12 mono)."
