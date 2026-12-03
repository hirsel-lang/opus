# `hirsel.ai/opus_native` and `hirsel.ai/opus_dnn`

Opus 1.5.2 VoIP encoding and decoding at 48 kHz, in mono or stereo, shipped as
pinned Contained WebAssembly SIMD128 modules (zero `Foreign` authority). Codec
state belongs to the task that opens it.

## Packages

- **`hirsel.ai/opus_native`** (workspace root): lean ~418 KB Contained Wasm32
  SIMD128 module with standard Opus VoIP encode/decode, in-band FEC, PLC and
  DTX. Neural DRED/OSCE calls refuse with `Unimplemented`.
- **`hirsel.ai/opus_dnn`** (`opus_dnn/`): opt-in sibling workspace member
  shipping the Contained Wasm32 SIMD128 module built with `--enable-dred
  --enable-osce` and Xiph's model weights. Decoder complexity 5 enables deep
  PLC, 6 selects LACE and 7 or higher selects NoLACE on wideband SILK frames.

Tests and programs declare the `Foreign[Opus]` entry binding in their manifests;
because both modules are `Contained`, consumers bind them with `authority: []`
and need no CLI `--grant Foreign=...`.

## Rebuild

Set `HIRSEL` to a toolchain with Contained foreign support, `ZIG` to Zig 0.16.0
and `LLVM_OBJCOPY` to `llvm-objcopy`. Run `./build.sh` (or `./build.sh standard`
/ `./build.sh dnn`) to compile the pinned libopus 1.5.2 release tarball. Third-party
notices and license terms are in [`NOTICES.md`](NOTICES.md) and
[`COPYING.opus`](COPYING.opus).

## Test

```sh
hirsel fmt --check --signatures .
hirsel check . --frozen
hirsel check opus_dnn --frozen
hirsel audit . --frozen
hirsel audit opus_dnn --frozen
hirsel test . --locked --backend cranelift,llvm
hirsel test opus_dnn --locked --backend cranelift,llvm
scripts/test-rfc8251.sh /tmp/rfc8251-work
```

The RFC 8251 script checks every mono and stereo decode against Xiph's `opus_compare`.
