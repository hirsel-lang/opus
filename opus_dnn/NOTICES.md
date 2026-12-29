# Third-Party Notices

This package (`hirsel.ai/opus_dnn`) is licensed under the MIT license, with the
following third-party software bundled inside its WebAssembly module.

## libopus 1.5.2 (with DRED and OSCE neural model weights)

- **Upstream:** https://github.com/xiph/opus/tree/ddbe48383984d56acd9e1ab6a090c54ca6b735a6 (`ddbe48383984d56acd9e1ab6a090c54ca6b735a6`, release `v1.5.2`; release tarball https://downloads.xiph.org/releases/opus/opus-1.5.2.tar.gz)
- **Files:** `native/opus_dnn.wasm`
- **Changes:** Compiled from upstream libopus 1.5.2 with `--enable-dred --enable-osce` (including Xiph's bundled DRED and OSCE neural model weights), `c/vec_wasm.h` WebAssembly SIMD kernels, and the Hirsel C shim.
- **License:** BSD-3-Clause with royalty-free Opus patent licenses (IETF IPR 1524, 1914, and 1526). See the complete verbatim upstream license and patent grants in [`COPYING.opus`](COPYING.opus).
