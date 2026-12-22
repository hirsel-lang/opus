#!/bin/bash
# Rebuild the Contained Opus WebAssembly guests from the pinned Xiph release.
# Usage: ./build.sh [standard|dnn|all] [-- <extra hirsel inspect args>]
set -euo pipefail
cd "$(dirname "$0")"
compiler=${HIRSEL:-hirsel}
zig=${ZIG:-zig}
objcopy=${LLVM_OBJCOPY:-llvm-objcopy}

mode=all
case ${1:-} in
    standard|dnn|all) mode=$1; shift ;;
    --dnn) mode=dnn; shift ;;
esac
if [[ ${1:-} == -- ]]; then
    shift
fi
extra_args=("$@")

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

archive="$stage/opus-1.5.2.tar.gz"
if [[ -n ${OPUS_TARBALL:-} ]]; then
    cp "$OPUS_TARBALL" "$archive"
else
    curl --fail --silent --show-error --location \
        https://downloads.xiph.org/releases/opus/opus-1.5.2.tar.gz -o "$archive"
fi
printf '%s  %s\n' 65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1 "$archive" |
    sha256sum --check --strict -

root=$PWD
flags=(-O2 -msimd128 -ffp-contract=off -DNDEBUG -DOVERRIDE_celt_fatal "-ffile-prefix-map=$stage=.")

build_variant() {
    local variant=$1
    local pkg_dir=$2
    local foreign_mod=$3
    local prefix=$4
    local out_wasm=$5
    local manifest=$6
    shift 6
    local features=("$@")

    local vstage="$stage/$variant"
    mkdir -p "$vstage"
    tar -xf "$archive" -C "$vstage"
    local opus="$vstage/opus-1.5.2"
    # libopus has neural SIMD kernels only for x86 and ARM; add ours.
    cp "$root/c/vec_wasm.h" "$opus/dnn/vec_wasm.h"
    sed -i 's|^#include "vec_neon.h"$|&\n#elif defined(__wasm_simd128__)\n#include "vec_wasm.h"|' "$opus/dnn/vec.h"
    grep -q vec_wasm.h "$opus/dnn/vec.h"

    mkdir -p "$(dirname "$out_wasm")"
    if [[ ! -f $out_wasm ]]; then
        : > "$out_wasm"
    fi
    "$compiler" inspect "$pkg_dir" --foreign-header "$foreign_mod" "${extra_args[@]}" > "$vstage/native.h"
    "$compiler" inspect "$pkg_dir" --foreign-abi "$foreign_mod" "${extra_args[@]}" > "$vstage/abi.txt"

    (
        cd "$opus"
        CC="$zig cc -target wasm32-wasi" AR="$zig ar" RANLIB="$zig ranlib" CFLAGS="${flags[*]}" \
            ./configure --host=wasm32-unknown-wasi --disable-shared --disable-rtcd \
            --disable-intrinsics --disable-doc --disable-extra-programs "${features[@]}"
        make -j "${HIRSEL_MAX_JOBS:-2}" libopus.la
    )

    local exports=("--export=${prefix}loan_area")
    while IFS= read -r name; do
        exports+=("--export=${prefix}${name}")
    done < <(sed -n 's/^pub fn \([a-z_0-9]*\)(.*/\1/p' "$pkg_dir/native.hirsel")
    for i in "${!exports[@]}"; do exports[i]="-Wl,${exports[i]}"; done

    "$zig" cc -target wasm32-wasi "${flags[@]}" -mexec-model=reactor -std=c11 \
        -Wno-unused-command-line-argument "-DHOPUS_PREFIX=$prefix" \
        -I "$vstage" -I "$opus" -I "$opus/include" \
        "$root/c/hirsel_opus.c" "$opus/.libs/libopus.a" \
        -Wl,--strip-all -Wl,-z,stack-size=524288 "${exports[@]}" -o "$vstage/out.wasm"
    # The manifest binds no imports, so the module must have none (FFI-11).
    if grep -q wasi_snapshot_preview1 "$vstage/out.wasm"; then
        printf '%s imports WASI functions\n' "$variant" >&2
        exit 1
    fi
    "$objcopy" --add-section="hirsel_abi=$vstage/abi.txt" "$vstage/out.wasm"
    local pin
    pin=$(sha256sum "$vstage/out.wasm" | cut -d' ' -f1)
    awk -v pin="$pin" '
        /^[[:space:]]*sha256: "[0-9a-f]+",$/ { sub(/"[0-9a-f]+"/, "\"" pin "\""); ++pins }
        { print }
        END { if (pins != 1) exit 1 }
    ' "$manifest" > "$vstage/hirsel.hdata"
    cp "$vstage/out.wasm" "$out_wasm"
    cp "$vstage/hirsel.hdata" "$manifest"
    printf 'built %s: %s (%s bytes)\n' "$variant" "$pin" "$(wc -c < "$out_wasm")"
}

if [[ $mode == standard || $mode == all ]]; then
    build_variant standard . "hirsel.ai/opus_native@1/native" "hopus_" \
        "native/opus.wasm" "hirsel.hdata"
fi

if [[ $mode == dnn || $mode == all ]]; then
    build_variant dnn opus_dnn "hirsel.ai/opus_dnn@1/native" "hopusdnn_" \
        "opus_dnn/native/opus_dnn.wasm" "opus_dnn/hirsel.hdata" \
        --enable-dred --enable-osce
fi
