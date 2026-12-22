# hirsel.ai/opus

Native Hirsel packet framing and range decoding for [RFC 6716](https://www.rfc-editor.org/rfc/rfc6716)
with [RFC 8251](https://www.rfc-editor.org/rfc/rfc8251). This workspace has no
foreign bindings. PCM synthesis, loss recovery and encoding are still pending.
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
  including a TOC-only silence packet.
- `conceal(mut dec, mut work, samples, mut pcm)` handles missing audio.
- `recover(mut dec, mut work, next_packet, samples, mut pcm)` requests FEC
  for the loss before the next packet.
- `reset(mut dec)` clears the stream while preserving output channels.

At present decode and recovery validate framing and capacity, then return
`Error(Unsupported(mode))`. Concealment has no decoded history and returns
`Error(NoHistory)` for a valid request. No PCM is written on these refusals.
The internal range reader uses integer arithmetic, independent forward and
reverse byte cursors, and bit counts in whole or eighth bits.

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
fresh state per stream. It checks aggregate packet duration against the
reference length even when a mode is missing. An unsupported packet
disqualifies the whole stream.
Only complete PCM runs go to Xiph 1.5.2's separate `opus_compare` process.
Either original reference (`.dec` or `m.dec`) may satisfy Q ≥ 0%. Exit 0
requires 24 passes. Exit 2 reports incomplete support. Missing inputs,
invalid framing and comparison failures are errors. These checks do not
establish listening quality, isolation or playback deadlines.
