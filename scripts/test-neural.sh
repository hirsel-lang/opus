#!/bin/sh
# Requires hirsel.ai/opus_dnn to equal an unmodified native build of libopus
# 1.5.2 byte for byte: DRED packets from the encoder, and decodes at complexity
# 5 (deep PLC), 6 (LACE) and 7 (NoLACE), without loss, with losses to conceal
# and with losses that DRED recovers.
# Usage: test-neural.sh [work dir], with $OPUS_RFC8251_DIR holding the extracted
# RFC 8251 vectors (test-rfc8251.sh leaves them in <its work dir>/opus_newvectors).
set -eu
repo=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
speech=${OPUS_RFC8251_DIR:?set it to the extracted RFC 8251 vectors}/testvector04.bit
work=${1:-$(mktemp -d "${TMPDIR:-/tmp}/opus-neural.XXXXXX")}
mkdir -p "$work"
work=$(CDPATH='' cd -- "$work" && pwd)
compiler=${HIRSEL:-hirsel}

tarball="$work/opus-1.5.2.tar.gz"
if [ ! -f "$tarball" ]; then
    curl --fail --silent --show-error --location \
        https://downloads.xiph.org/releases/opus/opus-1.5.2.tar.gz -o "$tarball.part"
    mv "$tarball.part" "$tarball"
fi
printf '%s  %s\n' 65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1 "$tarball" |
    sha256sum --check --strict -

# The module is built from the portable C code without float approximations, so
# the reference must not take upstream's SSE kernels either.
rm -rf "$work/opus-1.5.2"
tar -xzf "$tarball" -C "$work"
if ! (
    cd "$work/opus-1.5.2"
    CFLAGS="-O2 -ffp-contract=off -U__SSE2__ -U__SSE__" ./configure --disable-shared \
        --disable-rtcd --disable-intrinsics --disable-float-approx --disable-doc \
        --enable-dred --enable-osce
    make -j "${JOBS:-4}" opus_demo
) > "$work/reference.log" 2>&1; then
    tail -n 40 "$work/reference.log" >&2
    exit 1
fi
demo="$work/opus-1.5.2/opus_demo"

ws="$work/ws"
rm -rf "$ws"
mkdir -p "$ws"
cp "$repo"/*.hirsel "$ws/"
cp -R "$repo/native" "$repo/opus_dnn" "$repo/opus_vectors" "$ws/"
cp -R "$repo/scripts/neural_decode" "$ws/runner"
sed 's/"opus_dnn"/"opus_dnn", "runner"/' "$repo/hirsel.hdata" > "$ws/hirsel.hdata"
(cd "$ws" && "$compiler" lock . >/dev/null && "$compiler" build runner --frozen -o decode)

stage="$work/stage"
rm -rf "$stage"
mkdir -p "$stage/reference"
cd "$stage"
quiet() {
    "$@" > "$work/demo.log" 2>&1 || { cat "$work/demo.log" >&2; exit 1; }
}
quiet "$demo" -d 48000 1 "$speech" speech.pcm
quiet "$demo" -e voip 48000 1 32000 -complexity 8 -loss 20 speech.pcm conceal.bit
quiet "$demo" -e voip 48000 1 32000 -complexity 8 -loss 20 -dred 20 speech.pcm redundancy.bit
cp conceal.bit enhance.bit
# Bursts of one to four lost packets, about 17% in all, one line per packet.
awk 'BEGIN {
    x = 7
    for (i = 0; i < 20000; i++) {
        if (burst > 0) { burst--; print 1; continue }
        x = (x * 1103515245 + 12345) % 2147483648
        if (i > 5 && int(x / 65536) % 100 < 8) { burst = int(x / 8388608) % 4; print 1 }
        else print 0
    }
}' > conceal.loss
cp conceal.loss redundancy.loss
sed 's/1/0/' conceal.loss > enhance.loss

"$ws/decode"
echo "PASS DRED packets equal upstream"
failed=0
for stream in enhance conceal redundancy; do
    for complexity in 5 6 7; do
        name="${stream}_$complexity.pcm"
        quiet "$demo" -d 48000 1 -dec_complexity "$complexity" -lossfile "$stream.loss" \
            "$stream.bit" "reference/$name"
        if [ -s "reference/$name" ] && cmp "reference/$name" "$name"; then
            echo "PASS $stream at complexity $complexity equals upstream"
        else
            echo "FAIL: $stream at complexity $complexity differs from upstream" >&2
            failed=1
        fi
    done
done
# Every setting must reach a different decoder path, or equality shows nothing.
for pair in "enhance_5 enhance_6" "enhance_6 enhance_7" "conceal_5 enhance_5" \
    "redundancy_5 conceal_5"; do
    if cmp -s "reference/${pair% *}.pcm" "reference/${pair#* }.pcm"; then
        echo "FAIL: upstream decodes ${pair% *} and ${pair#* } alike" >&2
        failed=1
    fi
done
exit "$failed"
