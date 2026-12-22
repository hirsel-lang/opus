# hirsel.ai/opus

Native Hirsel Opus decoding for [RFC 6716](https://www.rfc-editor.org/rfc/rfc6716)
with [RFC 8251](https://www.rfc-editor.org/rfc/rfc8251). This workspace has no
foreign bindings. It decodes SILK, hybrid and CELT packets to 48 kHz
mono or stereo. Loss concealment, FEC recovery, DTX, transitions requiring
concealment and encoding are still pending.
Keep live packets on the contained packages.

## Reading packets

```hirsel
let mut p = opus.packet()
let samples = opus.parse(mut p, data)?
let mut at = p.payload
for i in 0u64 .. p.count {
    let end = at + p.lengths[i]
    let frame = list.slice(data, at, end)
    // Consume this frame before advancing.
    at = end
}
```

The result counts samples per channel at 48 kHz. A valid packet has at most
48 frames, 1,275 bytes per frame and 5,760 samples per channel. A zero-byte
frame is legal. Empty input is invalid. For Appendix B concatenations, use
`parse_delimited` and advance by `p.packet_bytes`, including padding.
Read the layout only on success. Parsing has fixed storage (48 lengths plus
metadata), visits each length field once and scans the padding length chain
once. Each continuation accounts for 255 input bytes. It never copies audio.

## Playout boundary

Create one `opus.decoder(Mono)` or `opus.decoder(Stereo)` per stream and
`opus.scratch()` for each simultaneous call. Supply a pre-sized interleaved
`List[f32]` with 960 samples for 20 ms mono or up to 11,520 for 120 ms stereo.
The following plain functions require no grants, are checked `noalloc` and
do not wait. Durations and successful return counts are samples per channel.

- `decode(mut dec, mut work, packet, mut pcm)` takes a received packet,
  returning interleaved PCM on success. A TOC-only packet needs concealment.
- `conceal(mut dec, mut work, samples, mut pcm)` handles missing audio.
- `recover(mut dec, mut work, next_packet, samples, mut pcm)` requests FEC
  for the loss before the next packet.
- `reset(mut dec)` clears the stream while preserving output channels.
- `final_range(dec)` returns the last decoded frame’s entropy range or zero
  after reset. Compare it with `OPUS_GET_FINAL_RANGE` on a stock decoder.

```hirsel
let mut dec = opus.decoder(Mono)
let mut work = opus.scratch()
let mut pcm: List[f32] = list.with_capacity(opus.MAX_SAMPLES)
list.fill(mut pcm, opus.MAX_SAMPLES, 0.0)
let frames = opus.decode(mut dec, mut work, packet, mut pcm)?
```

Frames shorter than two bytes and recovery requests
return `Error(Unsupported(mode))` after input validation.
Concealment returns `NoHistory` before the first decode and `Unsupported`
with the last decoded mode afterwards. Treat the first unsupported packet as a break in the stream.
Decode commits history and PCM only after every frame succeeds. Reuse
scratch across streams sequentially. Reset the decoder at a new stream.

## SILK and hybrid limits

SILK reconstructs fixed-point speech at 8, 12 or 16 kHz and resamples to
48 kHz. Each channel processes at most three 20 ms speech frames per Opus
frame, with up to four subframes each. A speech frame uses at most 320
input-rate samples, 16 LPC coefficients and 20 pulse blocks. A block has
at most ten pulse escapes and four levels of shell splits. The decoder
reads any repair data before normal speech without synthesizing it.

Each channel keeps 320 past samples, 16 line frequencies, 16 LPC samples
and 21 resampler values. Shared speech scratch holds 644 channel samples,
640 pitch values, 648 resampling values and 320 excitation values, all
`i64`. The two channels reuse the pitch, resampling and excitation arrays.

Hybrid frames share one entropy cursor. CELT starts at band 17 and adds
its high bands to the 16 kHz speech resampled to 48 kHz. A transition can
carry a separate 5 ms CELT frame. Scratch reserves 480 `f32` samples for
this audio. The decoder blends over 120 samples per channel and includes
the redundant frame’s range in `final_range`. A switch without redundancy
can still need a concealment fade, which is pending.

## CELT limits

The decoder uses integer range arithmetic and eighth-bit allocation, then
floating-point spectral reconstruction and an inverse MDCT. Each frame has
at most 21 bands per channel and 960 samples per channel. A band has at most
176 coefficients. Recursive splits halve the dimension at most four times.
The pulse decoder stores one row of at most 130 counts. The FFT uses at most
480 complex values. Short transforms share the same storage.

Per stream, the main storage is 2,048 filtered samples, 120 overlap samples
and 126 energy values, all `f32`. Scratch includes an 11,520-sample PCM staging
area, two 1,920-value spectral arrays, 176 folding values and 3,900 transform
values. These are array capacities, excluding metadata and stack temporaries.
The synthesis law runs a two-frame stock packet with `bound bytes 0` and
checks the mono downmix and stereo output against Xiph 1.5.2 after reset.

## Reproduce

From this directory with Hirsel on PATH, run

```sh
hirsel test . --frozen --all -j 4 --test-timeout 300
../scripts/test-rfc8251.sh --hirsel "$HOME/.cache/opus-rfc8251"
```

The second command fetches the [Xiph vectors](https://downloads.xiph.org/releases/opus/opus_testvectors-rfc8251.tar.gz)
outside Git and verifies SHA-256
`6b26a22f9ba87b2b836906a9bb7afec5f8e54d49553b1200382520ee6fedfa55`.
The Hirsel runner reads all 12 streams in mono and stereo at 48 kHz, with
fresh state per stream. It checks nonzero packet range words on decoded
packets and aggregate packet duration against the
reference length even when a mode is missing. An unsupported packet
disqualifies the whole stream.
Only complete PCM runs go to Xiph 1.5.2's separate `opus_compare` process.
Either original reference (`.dec` or `m.dec`) may satisfy Q ≥ 0%. Exit 0
requires 24 passes. Exit 2 reports incomplete support. Missing inputs,
invalid framing and comparison failures are errors. These checks do not
establish listening quality, isolation or playback deadlines.
