# `hirsel.ai/opus_native`

Native `libopus` 1.5.2 VoIP audio encoder and decoder for Hirsel (`OPUS_APPLICATION_VOIP`, 48 kHz, mono or stereo), shipped as FFI-3 prefixed static archives (`hopus_*`) for `x86_64-unknown-linux-gnu` and `aarch64-apple-darwin`.

## Build options

- **Upstream source:** `opus-1.5.2.tar.gz` from `opus-codec.org` (`SHA-256: 65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1`), vendored minimally under `vendor/opus/` with its `COPYING` file.
- **DRED, deep PLC and OSCE:** **On** (`ENABLE_DRED`, `ENABLE_DEEP_PLC`, `ENABLE_OSCE`, the `--enable-dred --enable-osce` build). The model weights are the C tables the 1.5.2 release tarball ships in `dnn/*_data.c` (~17 MiB of source), compiled into the archive; nothing is downloaded or loaded at run time. This grows each archive from ~0.5 MB to ~5.5 MB; the weights sit in read-only data.
- **DRED (Deep REDundancy):** `set_dred_duration` (`OPUS_SET_DRED_DURATION`, 10 ms frames up to 104) makes each packet carry up to 1.04 s of redundancy when the expected loss and bitrate leave room for it. A `DredDecoder` (`opus_dred_decoder_create`) and a `Dred` state (`opus_dred_alloc`) each own and free their native allocation; `dred_parse` (`opus_dred_parse`, processing not deferred) reads a packet's redundancy, and `decode_dred` / `decode_dred_f32` (`opus_decoder_dred_decode` / `_float`) rebuild a lost frame from it.
- **Decoder complexity:** `set_decoder_complexity` (`OPUS_SET_COMPLEXITY` on the decoder, 0..=10, default 0). In libopus 1.5, complexity 5 and above enables deep PLC, 6 enables LACE and 7 and above NoLACE, the two Opus Speech Coding Enhancement (OSCE) models for wideband SILK frames (`DECODER_COMPLEXITY_LACE`, `DECODER_COMPLEXITY_NOLACE`).
- **Runtime isolation:** Floating-point C11 build with `VAR_ARRAYS`, `FLOAT_APPROX`, and no RTCD (the neural code uses the baseline SSE2 or NEON kernels) — zero callbacks, zero threads, zero OS calls, zero mutable global state (no `.data` or `.bss`), zero `.init_array` entries. Only `hopus_*` symbols are exported.

## Testing

```sh
hirsel fmt --check --signatures .
hirsel check . --frozen
hirsel audit . --frozen
hirsel test . --locked --grant Foreign=hirsel.ai/opus_native@1/opus_native/Opus
```

Run the full 12-vector RFC 8251 conformance suite against Xiph's reference `opus_compare` tool:

```sh
scripts/test-rfc8251.sh /tmp/rfc8251-work
```
