# hirsel.ai/opus

Native Hirsel Opus for [RFC 6716](https://www.rfc-editor.org/rfc/rfc6716)
with [RFC 8251](https://www.rfc-editor.org/rfc/rfc8251). This workspace has no
foreign bindings. It decodes SILK, hybrid and CELT packets to 48 kHz
mono or stereo, including mode and bandwidth changes, DTX, packet loss
concealment and in-band FEC. The encoders produce mono CELT packets at
32 kbit/s and stereo CELT packets at 64 kbit/s.

## Live voice

Use one encoder per outgoing audience and a separate mono decoder per
talker. Keep one scratch area for capture and another for playout, reused
across sequential calls. The byte interface takes little-endian f32 at
48 kHz. Allocate the buffers once, including their writable lengths.

```hirsel
let mut tx: Inline[opus.Encoder, 2] = [opus.encoder(); 2]
let mut rx: Inline[opus.Decoder, 6] = [opus.decoder(Mono); 6]
let mut capture = opus.encode_scratch()
let mut playout = opus.scratch()
let mut packet: Bytes = list.with_capacity(opus.ENCODE_BYTES)
let mut pcm: Bytes = list.with_capacity(opus.VOICE_PCM_BYTES)
list.fill(mut packet, opus.ENCODE_BYTES, 0)
list.fill(mut pcm, opus.VOICE_PCM_BYTES, 0)
```

Pass exactly 3,840 bytes from the microphone and send the returned prefix.
Keep the packet length with each queued frame.

```hirsel
let n = opus.encode_voice(mut tx[route], mut capture, mic, mut packet)?
let data = list.slice(packet, 0, n)
let samples = opus.decode_voice(mut rx[slot], mut playout, VoicePacket(view data), mut pcm)?
```

Choose one input per 20 ms playout block. The caller owns packet ordering.

* Use `VoicePacket(view data)` for a received frame, including DTX.
* Use `VoiceLost` when a packet is missing or late. If the queue waited
  for that sequence number, play the late packet once when it arrives.
  Drop packets for sequence numbers the queue has already retired.
* Use `VoiceFec(view next)` only when the immediately following packet
  from this stream is available. Play that packet normally next block.
  SILK and hybrid packets can carry repair data. The local CELT encoder
  sends none, so a repair request for its packets uses classic PLC.

Call `reset(mut rx[slot])` on reassignment, audience change or restart
and `reset_encoder(mut tx[route])` at a new capture stream. All hot calls
are `noalloc`. Playout accepts 1–160 bytes, mono, exactly 960 samples
total and a mono decoder. It leaves PCM and history intact on refusal.
Only the first 3,840 output bytes are written on success.

The voice encoder keeps the first three digital-zero frames at 80 bytes
to flush overlap and silence the predictor. Then it sends up to twenty
one-byte DTX packets between full silence packets. Any nonzero input
resumes normal encoding immediately. This detects digital silence only.
There is no speech classifier, neural PLC, DRED or LACE. The
[six-stream check](bench/README.md#live-voice) measures the codec alone.

## Stereo streams

`stream_encoder(application, channels, bitrate)` checks the whole profile.
`Audio, Stereo, 64000` selects fullband dual stereo CELT, with separate
channel histories, energies and pulse vectors in one 160-byte CBR packet.
Silence uses the same packet size. `Voip, Mono, 32000` selects the mono
voice path above. Other combinations return `UnsupportedProfile`.

```hirsel
let mut tx = opus.stream_encoder(Audio, Stereo, 64000)?
let skip = opus.lookahead(tx)
let mut enc = opus.encode_scratch()
let mut packet: Bytes = list.with_capacity(opus.STEREO_ENCODE_BYTES)
list.fill(mut packet, opus.STEREO_ENCODE_BYTES, 0)
let n = opus.encode_f32(mut tx, mut enc, interleaved, mut packet)?
```

Supply 960 pairs of little-endian f32 samples in [-1, 1], left first,
7,680 bytes total. Store `skip` in samples per channel. Both transforms
have 120 samples of delay. To place the first input sample at a boundary
of B samples, prepend B minus `skip` zero pairs. For circular input start
reading `skip` pairs ahead of the desired phase. Include the delay when
padding the final packet to preserve the tail. `reset_stream_encoder`
clears both histories and `stream_range` without changing the profile.

```hirsel
let mut rx: Inline[opus.Decoder, 2] = [opus.decoder(Stereo); 2]
let mut work = opus.scratch()
let view_packet = list.slice(blob, start, end)
let n = opus.decode_view_f32(mut rx[lane], mut work, Some(view_packet), mut pcm)?
```

Provide a pre-sized 7,680-byte output for each stereo lane. The call
returns 960 samples per channel, accepts exactly 20 ms per packet, and
conceals 20 ms for `None`. Call `opus.reset(mut rx[lane])` on seek.
For the [stereo check](bench/README.md#stereo-streams), prime with
the preceding two packets in order, discarding their PCM. The two
lanes can share scratch sequentially. Other encoders or profiles may
need more preroll. The audio profile uses long blocks and independent
channel shapes throughout. It has no adaptive mid/side coding or VBR.

## Encoding 20 ms of mono audio

Create one encoder per stream and one scratch area for each concurrent
call. Allocate the input and packet buffers once. Each call consumes
exactly 960 finite samples in [-1, 1] at 48 kHz. The result is one
80-byte Opus packet including its TOC, with 120 samples (2.5 ms) of
lookahead. Keep consecutive frames in order to preserve the overlap.

```hirsel
let mut state = opus.encoder()
let mut work = opus.encode_scratch()
let mut packet: Bytes = list.with_capacity(opus.ENCODE_BYTES)
list.fill(mut packet, opus.ENCODE_BYTES, 0)
let bytes = opus.encode(mut state, mut work, pcm, mut packet)?
```

A successful call overwrites only the first `ENCODE_BYTES` bytes.
`encoder_range(state)` returns the entropy range for comparison with
the decoder. On error the encoder history, range and output are unchanged.
`reset_encoder(mut state)` clears the overlap, input filter and range.
Scratch can be reused across streams without resetting it.

The encoder uses fullband CELT with a long MDCT, intra energy prediction,
adaptive bit allocation and pyramid vector quantization. It emits ordinary
CBR packets during silence with `encode`. Encoder FEC, SILK, hybrid, transient
switching and other rates or durations remain open.

The hot call is grant-free and checked `noalloc`. State holds 120 overlap
samples, one pre-emphasis sample, a silence counter and a range word per
channel. Scratch has 3,840 transform floats, 1,080 window samples, 960
right-channel coefficients, 42 energy residuals, 176 pulse counts, four
176-value rows for the pulse search and a 159-byte entropy buffer plus counters. These
capacities exclude stack temporaries and the caller's PCM and packet.
There is one 480-point FFT per channel, at most 20 allocation boosts
per channel and 21 bands.
Each split halves its dimension at most four times. Each leaf searches
at most 128 pulses in at most 176 dimensions. See the [encoder checks](encode_check/README.md)
for stock interoperability, reconstruction error and CPU measurements.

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

A received frame of zero or one payload byte signals DTX. Pass the
received packet to `decode`. Use `conceal` for an actual gap, in multiples
of 120 samples up to 5,760. Without history either path produces silence.
Both advance the predictor when history exists and return a zero range.

When the next packet arrives in time, `recover` handles the requested
missing duration. It conceals any prefix and reads SILK repair frames from
the first Opus frame. Missing repair data and CELT use concealment.
Then call `decode` once for the arriving packet. A successful `recover`
reports samples produced, including any concealment. It does not certify
that the sender included FEC.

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
and 21 resampler values. Loss recovery adds two 320-value excitation
buffers and three 16-value filters per channel. Lost subframes use
attenuated pitch and random excitation with comfort noise. The next good
frame ramps up from the concealed energy. Shared speech scratch holds
644 channel samples, 640 pitch values, 648 resampling values and 320
excitation values, all
`i64`. The two channels reuse the pitch, resampling and excitation arrays.

Hybrid frames share one entropy cursor. CELT starts at band 17 and adds
its high bands to the 16 kHz speech resampled to 48 kHz. A transition can
carry a separate 5 ms CELT frame. Scratch reserves 480 `f32` samples for
this audio. The decoder blends over 120 samples per channel and includes
the redundant frame’s range in `final_range`. A mode switch without redundancy
can use up to 5 ms of concealment for the same transition.

## CELT limits

The decoder uses integer range arithmetic and eighth-bit allocation, then
floating-point spectral reconstruction and an inverse MDCT. Each frame has
at most 21 bands per channel and 960 samples per channel. A band has at most
176 coefficients. Recursive splits halve the dimension at most four times.
The pulse decoder reads a constant table of 4,557 counts. The FFT uses at most
480 complex values. Short transforms share the same storage.

Per stream, the main storage is two lines of 2,168 samples, 48 predictor
coefficients and 168 energy values, all `f32`. A line holds 2,048 filtered
samples, then 60 overlap samples and room to extrapolate 60 more. Scratch
includes an 11,520-sample PCM staging area, two 1,920-value spectral arrays,
528 folding values and 3,840 transform values. These are array capacities,
excluding metadata and stack temporaries.
The synthesis law runs a two-frame stock packet with `bound bytes 0` and
checks the mono downmix and stereo output against Xiph 1.5.2 after reset.

CELT concealment uses at most 2,048 past samples per channel, 155 coarse
pitch candidates and two neighborhoods of five refinements. It extrapolates
up to 960 samples plus 120 overlap samples with a 24-tap filter. Hybrid
high bands and long CELT losses use noise shaped by past band energies.
The predictor reuses the spectral arrays. At most 48 concealment units
fit in a call. Every packet and recovery call stages output in caller-owned
scratch. Decoder history is a fixed-size value copied for transactional
updates. There is no growing packet queue.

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


The [decoder checks](check/README.md) cover the Xiph prefix, padding,
transition and loss cases and a deterministic corrupt corpus. The
[CPU benchmark](bench/README.md) uses the same eight synthetic hybrid
packets in each decoder. It also times six independent streams with
concealment, FEC and DTX. The [offline worker](worker/README.md)
runs one stream per sandboxed process for isolation tests on Linux and
macOS. Calling the library directly shares the caller’s address space.
Keep using the contained packages for live packets.
