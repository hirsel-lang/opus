# Third-Party Notices

This repository redistributes compiled WebAssembly modules built from upstream
libopus and includes the upstream RFC 8251 comparison utility source.

## libopus 1.5.2

- **Source:** https://github.com/xiph/opus/tree/ddbe48383984d56acd9e1ab6a090c54ca6b735a6 (`ddbe48383984d56acd9e1ab6a090c54ca6b735a6`, release `v1.5.2`; tarball https://downloads.xiph.org/releases/opus/opus-1.5.2.tar.gz)
- **Copyright:** Copyright 2001-2023 Xiph.Org, Skype Limited, Octasic,
  Jean-Marc Valin, Timothy B. Terriberry, CSIRO, Gregory Maxwell,
  Mark Borgerding, Erik de Castro Lopo, Mozilla, Amazon
- **License:** BSD-3-Clause (full text in [`COPYING.opus`](COPYING.opus))
- **Patent licenses:** Royalty-free Opus patent licenses documented in
  [`COPYING.opus`](COPYING.opus) (IETF IPR 1524, 1914, and 1526).
- **Artifacts covered:**
  - `native/opus.wasm` (standard libopus 1.5.2 WebAssembly SIMD128 module)
  - `opus_dnn/native/opus_dnn.wasm` (see [`opus_dnn/NOTICES.md`](opus_dnn/NOTICES.md))
  - `scripts/opus_compare.c` (Xiph RFC 8251 perceptual comparison utility,
    BSD-3-Clause)
  - Full-length RFC 8251 test vectors downloaded by `scripts/test-neural.sh` and
    `scripts/test-rfc8251.sh`, pinned by SHA-256, are not redistributed in the
    scripts; verbatim prefixes of `testvector01`, `testvector07`, and
    `testvector12` ARE redistributed in `hirsel.ai/opus_vectors` (see
    [`opus_vectors/NOTICES.md`](opus_vectors/NOTICES.md)).
  - `c/vec_wasm.h` (WebAssembly SIMD versions of the kernels in libopus
    `dnn/vec.h`, BSD-3-Clause)

## Native Hirsel port

The reference revision for [Opus 1.5.2](https://github.com/xiph/opus/tree/ddbe48383984d56acd9e1ab6a090c54ca6b735a6)
is `ddbe48383984d56acd9e1ab6a090c54ca6b735a6`.
[Packet framing](opus/packet.hirsel) adapts `src/opus.c` by Jean-Marc Valin
and Koen Vos. [Entropy decoding](opus/entropy.hirsel) adapts `celt/entdec.c`,
`celt/entcode.c` and `celt/entcode.h` by Timothy B. Terriberry and Xiph.Org.
The source files retain the applicable two-clause BSD notices. See also
[COPYING.opus](COPYING.opus) and the [Opus patent grants](https://opus-codec.org/license/).

The native CELT decoder adapts `celt/celt_decoder.c`, `celt/celt.c`,
`celt/quant_bands.c`, `celt/laplace.c`, `celt/rate.c`, `celt/rate.h`,
`celt/bands.c`, `celt/mathops.h`, `celt/cwrs.c`, `celt/vq.c` and `celt/mdct.c`
at the same revision. The mode tables include values from `celt/modes.c`
and `celt/static_modes_float.h`. Copyright CSIRO, Xiph.Org Foundation,
Gregory Maxwell, Jean-Marc Valin and Timothy B. Terriberry. Individual
credits and license terms are preserved in the Hirsel sources.

The [SILK decoder](opus/silk.hirsel) and its companion `silk_*.hirsel`
files adapt the decoder, tables, gain and pitch routines, pulse and sign
decoding, NLSF and LPC conversion, stereo prediction and resampler under
`silk/` at the same revision. Copyright 2006–2011 Skype Limited and
2013 Koen Vos (`LPC_fit.c`). The sources retain the three-clause notices.
[Hybrid decoding and transitions](opus/transition.hirsel) adapt
`src/opus_decoder.c` by Jean-Marc Valin and Koen Vos, copyright 2010
Xiph.Org Foundation and Skype Limited, with its two-clause notice.

[Speech loss recovery](opus/silk_loss.hirsel) adapts `silk/PLC.c`,
`silk/PLC.h`, `silk/CNG.c`, `silk/sum_sqr_shift.c` and `silk/Inlines.h`
from the same revision, copyright 2006–2011 Skype Limited.
[CELT loss recovery](opus/celt_loss.hirsel) adapts `celt/celt_decoder.c`,
`celt/celt_lpc.c` and `celt/pitch.c`, copyright CSIRO, Xiph.Org Foundation
and Gregory Maxwell. The [decoder laws](opus/xiph_laws.hirsel) adapt
`tests/test_opus_decode.c`, `tests/test_opus_common.h` and
`tests/test_opus_padding.c` by Gregory Maxwell, Jüri Aedla and Ralph Giles,
copyright 2011–2013 Xiph.Org Foundation. Each file retains its BSD notice.
