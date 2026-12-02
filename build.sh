#!/bin/sh
set -eu
darwin_kit=
if [ "${1:-}" = --darwin ]; then
    if [ "$#" -lt 3 ]; then
        echo 'usage: build.sh --darwin KIT SCRATCH [hirsel inspect options]' >&2
        exit 2
    fi
    darwin_kit=$(cd "$2" && pwd)
    mkdir -p -- "$3"
    darwin_scratch=$(cd "$3" && pwd)
    shift 3
fi
cd "$(dirname "$0")"
root=$PWD
compiler=${HIRSEL:-hirsel}
if [ -n "$darwin_kit" ]; then
    . "$darwin_kit/foreign-env.sh"
    darwin_setup "$darwin_scratch"
else
    llvm=${LLVM_SYS_231_PREFIX:?set LLVM_SYS_231_PREFIX to the pinned LLVM tree}
    stage=$(mktemp -d "${TMPDIR:-/tmp}/hopus-build.XXXXXX")
fi
trap 'rm -rf "$stage"' EXIT

"$compiler" inspect . --foreign-header hirsel.ai/opus_native@1/native "$@" > "$stage/native.h"

opus="$root/vendor/opus"
defs="-DOPUS_BUILD -DENABLE_DEEP_PLC -DENABLE_DRED -DENABLE_OSCE -DVAR_ARRAYS -DFLOAT_APPROX -DHAVE_LRINT -DHAVE_LRINTF -DDISABLE_DEBUG_FLOAT -DPACKAGE_VERSION=\"1.5.2\""
incs="-I$opus -I$opus/include -I$opus/celt -I$opus/silk -I$opus/silk/float -I$opus/src -I$opus/dnn"

objs_list="$stage/objs.txt"
: > "$objs_list"
mkdir -p "$stage/obj"

if [ -n "$darwin_kit" ]; then
    cc_cmd="$darwin_kit/darwin-cc"
    base_flags="-std=c11 -O2 -flto -Wno-#warnings -fPIC -fno-math-errno -fno-strict-aliasing -ffile-prefix-map=$root=. $defs $incs"
else
    cc_cmd="$llvm/bin/clang"
    linux_release="-DNDEBUG -U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=0"
    base_flags="--target=x86_64-unknown-linux-gnu $linux_release -Wno-#warnings -std=c11 -O2 -fPIC -fno-ident -fno-math-errno -fno-strict-aliasing -ffile-prefix-map=$root=. $defs $incs"
fi

idx=0
for src in $(find "$opus" -name '*.c' | LC_ALL=C sort); do
    obj="$stage/obj/opus_$idx.o"
    # shellcheck disable=SC2086
    "$cc_cmd" $base_flags -c "$src" -o "$obj"
    printf '%s\n' "$obj" >> "$objs_list"
    idx=$((idx + 1))
done

adapter_obj="$stage/obj/hirsel_opus.o"
if [ -n "$darwin_kit" ]; then
    "$darwin_kit/darwin-cc" -std=c11 -O2 -flto -fPIC -fno-math-errno \
        -Wall -Wextra -Werror -Wno-unterminated-string-initialization \
        "-ffile-prefix-map=$root=." "-ffile-prefix-map=$stage=stage" \
        -I"$stage" -I"$opus/include" -c "$root/c/hirsel_opus.c" -o "$adapter_obj"
    darwin_math_obj="$stage/obj/hopus_darwin_math.o"
    "$darwin_kit/darwin-cc" -std=c11 -O2 -flto -fPIC -fno-math-errno -fno-builtin \
        -Wall -Wextra -Werror "-ffile-prefix-map=$root=." \
        -c "$root/c/hopus_darwin_math.c" -o "$darwin_math_obj"
    printf '%s\n' "$darwin_math_obj" >> "$objs_list"
else
    # shellcheck disable=SC2086
    "$llvm/bin/clang" --target=x86_64-unknown-linux-gnu $linux_release -std=c11 -O2 -fPIC -fno-ident -fno-math-errno \
        -Wall -Wextra -Werror -Wno-unterminated-string-initialization \
        "-ffile-prefix-map=$root=." "-ffile-prefix-map=$stage=stage" \
        -I"$stage" -I"$opus/include" -c "$root/c/hirsel_opus.c" -o "$adapter_obj"
fi
printf '%s\n' "$adapter_obj" >> "$objs_list"

if [ -n "$darwin_kit" ]; then
    mkdir -p "$root/native/aarch64-apple-darwin"
    archive="$stage/libhirsel_opus_native.a"
    # shellcheck disable=SC2046
    "$darwin_kit/foreign-archive.sh" "$archive" hopus_ $(cat "$objs_list")
    cp "$archive" "$root/native/aarch64-apple-darwin/libhirsel_opus_native.a"
    exit 0
fi

mkdir -p "$root/native/x86_64-unknown-linux-gnu"
# shellcheck disable=SC2046
"$llvm/bin/ld.lld" -r $(cat "$objs_list") -o "$stage/hopus.o"
"$llvm/bin/llvm-objcopy" --wildcard --keep-global-symbol='hopus_*' "$stage/hopus.o"
"$llvm/bin/llvm-objdump" --section-headers "$stage/hopus.o" > "$stage/sections"
"$llvm/bin/llvm-readelf" --symbols --relocations "$stage/hopus.o" > "$stage/symbols"
if grep -Eq '[[:space:]]\.(init|fini|ctors|dtors|init_array|fini_array|preinit_array)(\.|[[:space:]])' "$stage/sections" ||
   grep -Eq '[[:space:]](IFUNC|UNIQUE|R_X86_64_IRELATIVE|dlopen|dlmopen)(@|[[:space:]]|$)' "$stage/symbols"; then
    echo 'libopus archive contains an inadmissible ELF feature' >&2
    exit 1
fi
"$llvm/bin/llvm-ar" rcsD "$stage/libhirsel_opus_native.a" "$stage/hopus.o"
cp "$stage/libhirsel_opus_native.a" "$root/native/x86_64-unknown-linux-gnu/libhirsel_opus_native.a"
