# `hirsel.ai/opus_native`

Opus 1.5.2 VoIP encoding and decoding at 48 kHz, in mono or stereo. Hirsel loads a pinned
WebAssembly SIMD128 module. Codec state belongs to the task that opens it. Tests and
programs declare the `Foreign[Opus]` entry binding in their manifests.

## Rebuild

Set `HIRSEL` to a toolchain with Contained foreign support, `ZIG` to Zig 0.16.0 and
`LLVM_OBJCOPY` to llvm-objcopy. Run `./build.sh` to compile the release tarball
pinned in the script. Its [license](COPYING.opus) covers the bundled Opus code.

Use `./build.sh --dnn` to opt in to deep packet loss concealment, DRED and OSCE.
The resulting module includes Xiph's model weights. Decoder complexity 5 enables
deep PLC, 6 selects LACE and 7 or higher selects NoLACE on wideband SILK frames.
Both builds support Opus in-band FEC.

## Test

```sh
hirsel fmt --check --signatures .
hirsel check . --frozen
hirsel audit . --frozen
hirsel test . --locked --backend cranelift,llvm
scripts/test-rfc8251.sh /tmp/rfc8251-work
```

The RFC 8251 script checks every mono and stereo decode against Xiph's `opus_compare`.
