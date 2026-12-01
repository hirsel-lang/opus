# `hirsel.ai/opus_native`

Native `libopus` 1.5.2 VoIP audio encoder and decoder for Hirsel (`OPUS_APPLICATION_VOIP`, 48 kHz, mono or stereo), shipped as FFI-3 prefixed static archives (`hopus_*`) for `x86_64-unknown-linux-gnu` and `aarch64-apple-darwin`.

## Build options

- **Upstream source:** `opus-1.5.2.tar.gz` from `opus-codec.org` (`SHA-256: 65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1`), vendored minimally under `vendor/opus/` with its `COPYING` file.
- **DRED & deep-PLC:** **Off** (`ENABLE_DRED` and `ENABLE_DEEP_PLC` disabled, matching libopus defaults). Standard SILK/CELT PLC and in-band FEC are enabled without bundling ~17 MiB of DNN weight tables.
- **Runtime isolation:** Floating-point C11 build with `VAR_ARRAYS`, `FLOAT_APPROX`, and no RTCD — zero callbacks, zero threads, zero OS calls, zero global state, zero `.init_array` entries. Only `hopus_*` symbols are exported.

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
