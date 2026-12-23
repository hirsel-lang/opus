# `hirsel.ai/opus_native` and `hirsel.ai/opus_dnn`

Opus 1.5.2 VoIP encoding and decoding at 48 kHz, in mono or stereo, shipped as
pinned Contained WebAssembly SIMD128 modules. Codec state belongs to the task that
opens it.

## Packages

- **`hirsel.ai/opus_native`** (workspace root): lean ~418 KB Contained Wasm32
  SIMD128 module with standard Opus VoIP encode/decode, in-band FEC, PLC and
  DTX. Neural DRED/OSCE calls refuse with `Unimplemented`.
- **`hirsel.ai/opus_dnn`** (`opus_dnn/`): opt-in sibling workspace member
  shipping the Contained Wasm32 SIMD128 module built with `--enable-dred
  --enable-osce` and Xiph's model weights. Decoder complexity 5 enables deep
  PLC, 6 selects LACE and 7 or higher selects NoLACE on wideband SILK frames.

A consumer binds either package with `authority: [Foreign]`: the compiler counts a
Contained module as `Foreign` too, and refuses `authority: []` (CAP-10). A program lists
`Foreign("hirsel.ai/opus_native@1/opus_native/Opus")` in its manifest grants, takes
`Foreign[opus_native.Opus]` in `main` and runs without a `--grant` flag. Tests that take it
need `hirsel test --grant Foreign=hirsel.ai/opus_native@1/opus_native/Opus`.
For `opus_dnn` the name is `hirsel.ai/opus_dnn@1/opus_dnn/Opus`.

The separate [native Hirsel package](opus/README.md) decodes mono and stereo
SILK, hybrid and CELT packets at 48 kHz. It supports DTX, concealment and
in-band FEC. Keep using the contained packages for live traffic.

## Rebuild

Set `HIRSEL` to a toolchain with Contained foreign support, `ZIG` to Zig 0.16.0
and `LLVM_OBJCOPY` to `llvm-objcopy`. Run `./build.sh` (or `./build.sh standard`
/ `./build.sh dnn`) to compile the pinned libopus 1.5.2 release tarball. The build adds
[`c/vec_wasm.h`](c/vec_wasm.h), WebAssembly SIMD versions of libopus's neural
kernels, which upstream has only for x86 and ARM. Third-party
notices and license terms are in [`NOTICES.md`](NOTICES.md) and
[`COPYING.opus`](COPYING.opus).

## Test

```sh
hirsel fmt --check --signatures .
hirsel check . --frozen
hirsel check opus_dnn --frozen
hirsel audit . --frozen
hirsel audit opus_dnn --frozen
hirsel test . --all --locked --grant Foreign=hirsel.ai/opus_native@1/opus_native/Opus
hirsel test opus_dnn --all --locked --grant Foreign=hirsel.ai/opus_dnn@1/opus_dnn/Opus
scripts/test-rfc8251.sh /tmp/rfc8251-work
OPUS_RFC8251_DIR=/tmp/rfc8251-work/opus_newvectors scripts/test-neural.sh /tmp/neural-work
```

The RFC 8251 script checks every mono and stereo decode of both packages against
Xiph's `opus_compare`. The neural script builds the unmodified libopus 1.5.2
release and requires `opus_dnn` to equal it byte for byte: DRED packets from the
encoder, and decodes with LACE, NoLACE, deep PLC and DRED recovery at decoder
complexities 5, 6 and 7. The reference is the portable C code without fast float
approximations, which is what the module is built from; upstream's x86 kernels
round differently and diverge from it after a loss.

## Browser

`web/opus.js` runs the same pinned `native/opus.wasm` in a browser, with the
`opus_native.hirsel` API and argument checks (`loadOpus(url)`, then `encoder`,
`decoder`, `encodeF32`, `decodeF32` with `null` for PLC, `decodeFecF32`, the
encoder and decoder settings, and the DRED calls, which refuse with
`Unimplemented`). Errors are thrown as `OpusError` with the same names.
`web/contained.js` is the host: it admits the module by its SHA-256 pin and
shape (FFI-11), refuses any import, lays out copied loans through
`hopus_loan_area` and copies exclusive loans back only on a normal return
(FFI-12), and discards the instance on a trap, orphaning its handles (FFI-13).
It enforces no byte limit or step bound. Callers pass `Uint8Array` views of
their own buffers, so decoding into a pooled PCM block allocates nothing in
linear memory after the first call.

Only the lean module is offered to browsers. `opus_dnn.wasm` is 5.4 MB, so a
web build keeps decoder complexity below 5 and turns DRED off. The lean decoder still decodes `opus_dnn` packets that carry DRED and ignores the
extension. On the parity fixture, its output matches the `opus_dnn` decoder at
complexity 0 except for the first frame after a DTX gap (SNR 62 dB).

```sh
(cd web/test && npm ci)   # pinned Playwright
web/test/browser.sh       # RFC 8251: native vs Chromium and Firefox, byte for byte
web/test/run.sh           # parity.mjs, then browser.sh
```

`browser.sh` decodes the 12 RFC 8251 vectors (archive pinned by SHA-256 in
`scripts/test-rfc8251.sh`) with the native decoder and scores them with
`opus_compare`, then decodes them in Chromium and Firefox through
`web/opus.js`. Every stream must equal the native PCM byte for byte and pass
`opus_compare`; anything short of 12 of 12 vectors per browser is red. The
`Browser RFC 8251` workflow runs it on changes to the web build or the decoder
and nightly. `$CHROME` and `$FIREFOX` select local binaries instead of
Playwright's; `$OPUS_BROWSERS` picks the browsers.

`run.sh` also checks that Chromium and the native contained runtime produce the
same bytes for VoIP and music encode and for decode with PLC and FEC losses,
that linear memory stays constant over the loan steady state, that pin and
handle refusals work, and that discard behaves correctly on a trap.
