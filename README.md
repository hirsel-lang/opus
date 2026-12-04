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

## Browser

`web/opus.js` runs the same pinned `native/opus.wasm` in a browser, with the
`opus_native.hirsel` API and argument checks (`loadOpus(url)`, then `encoder`,
`decoder`, `encodeF32`, `decodeF32` with `null` for PLC, `decodeFecF32`, the
encoder and decoder settings, and the DRED calls, which refuse with
`Unimplemented`). Errors are thrown as `OpusError` with the same names.
`web/contained.js` is the host: it admits the module by its SHA-256 pin and
shape (FFI-11), answers the null WASI imports, lays out copied loans through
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
web/test/run.sh   # needs node >= 22, $CHROME, cc, and $OPUS_RFC8251_DIR
```

`run.sh` checks that Chrome and the native contained runtime produce the same
bytes for VoIP and music encode and for decode with PLC and FEC losses. It
also checks that linear memory stays constant over the loan steady state, that
pin and handle refusals work, and that discard behaves correctly on a trap.
Then it decodes all 24 RFC 8251 streams in Chrome and scores them with
`opus_compare`.
