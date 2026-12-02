#!/bin/bash
# Rebuild the Opus guest from the pinned Xiph release.
set -euo pipefail
cd "$(dirname "$0")"
compiler=${HIRSEL:-hirsel}
zig=${ZIG:-zig}
objcopy=${LLVM_OBJCOPY:-llvm-objcopy}
features=()
test_source=tests_standard.hirsel
case ${1:-} in
    --dnn) features=(--enable-dred --enable-osce); test_source=tests_dnn.hirsel; shift ;;
esac
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

"$compiler" inspect . --foreign-header hirsel.ai/opus_native@1/native "$@" > "$stage/native.h"
"$compiler" inspect . --foreign-abi hirsel.ai/opus_native@1/native "$@" > "$stage/abi.txt"
archive="$stage/opus-1.5.2.tar.gz"
if [[ -n ${OPUS_TARBALL:-} ]]; then
    cp "$OPUS_TARBALL" "$archive"
else
    curl --fail --silent --show-error --location \
        https://downloads.xiph.org/releases/opus/opus-1.5.2.tar.gz -o "$archive"
fi
printf '%s  %s\n' 65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1 "$archive" |
    sha256sum --check --strict -
tar -xf "$archive" -C "$stage"
root=$PWD
opus="$stage/opus-1.5.2"
flags=(-O2 -msimd128 -ffp-contract=off -DNDEBUG "-ffile-prefix-map=$stage=.")
(
    cd "$opus"
    CC="$zig cc -target wasm32-wasi" AR="$zig ar" RANLIB="$zig ranlib" CFLAGS="${flags[*]}" \
        ./configure --host=wasm32-unknown-wasi --disable-shared --disable-rtcd \
        --disable-intrinsics --disable-doc --disable-extra-programs "${features[@]}"
    make -j "${HIRSEL_JOBS:-2}" libopus.la
)
exports=(--export=hopus_loan_area)
while IFS= read -r name; do
    exports+=("--export=hopus_$name")
done < <(sed -n 's/^pub fn \([a-z_0-9]*\)(.*/\1/p' native.hirsel)
for i in "${!exports[@]}"; do exports[i]="-Wl,${exports[i]}"; done
"$zig" cc -target wasm32-wasi "${flags[@]}" -mexec-model=reactor -std=c11 -Wno-unused-command-line-argument \
    -I "$stage" -I "$opus" -I "$opus/include" "$root/c/hirsel_opus.c" "$opus/.libs/libopus.a" \
    -Wl,--strip-all -Wl,-z,stack-size=524288 "${exports[@]}" -o "$stage/opus.wasm"
"$objcopy" --add-section="hirsel_abi=$stage/abi.txt" "$stage/opus.wasm"
pin=$(sha256sum "$stage/opus.wasm" | cut -d' ' -f1)
awk -v pin="$pin" -v test_source="$test_source" '
    { sub(/tests_(dnn|standard)[.]hirsel/, test_source) }
    /^[[:space:]]*sha256: "[0-9a-f]+",$/ { sub(/"[0-9a-f]+"/, "\"" pin "\""); ++pins }
    { print }
    END { if (pins != 1) exit 1 }
' hirsel.hcfg > "$stage/hirsel.hcfg"
cp "$stage/opus.wasm" native/opus.wasm
cp "$stage/hirsel.hcfg" hirsel.hcfg
