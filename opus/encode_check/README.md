# Mono CELT encoder checks

This offline harness exchanges fixed-size files with two independent
programs. The encoder has no foreign dependency. Use a fresh directory
for each stream, with one persistent decoder per stream.

## Build and run

From the repository root, stage the contained reader outside the checkout
so the two shipping packages stay unchanged.

```sh
set -eu
work=$(mktemp -d)
(cd opus && hirsel build encode_check --release --frozen -o enc)
mv opus/enc "$work/"
cp opus_native.hirsel native.hirsel "$work/"
cp -R native scripts/check_contained "$work/"
sed -e 's/members: .*/members: ["check_contained"],/' \
    -e '/tests: Some(Tests(/,/^        )),/d' hirsel.hdata > "$work/hirsel.hdata"
(cd "$work" && hirsel lock . && hirsel build check_contained --release --frozen -o contained-check)
```

With a nonempty `input.pcm` in the stream directory, run the three commands
below. Input is little-endian signed PCM16 at 48 kHz mono, 1–8,192
complete frames of 960 samples. The encoder converts each sample to
float by dividing by 32,768 and checks zero byte funding across the loop.

```sh
"$work/enc"
"$work/enc" --decode
"$work/contained-check"
```

The first command writes `packets.bin` (80 bytes per frame) and
`ranges.bin` (one little-endian u32 per frame). The other commands
decode the same packets to `native.f32` and `contained.f32`, interleaved
little-endian mono floats. Both require 960 output samples per record.
The native reader also requires exact final ranges. For the reverse
direction supply the two files from the stock encoder and run only
the two decode commands.

Use [Xiph Opus v1.5.2](https://github.com/xiph/opus/tree/v1.5.2)
as a separate process. Use a 48 kHz mono decoder with
`opus_decode_float(d, packet, 80, pcm, 960, 0)`. Require 960 samples,
finite output and equality of `OPUS_GET_FINAL_RANGE` with each record.
For the stock encode arm use `OPUS_APPLICATION_RESTRICTED_LOWDELAY`,
32,000 bit/s, VBR off and complexity 10. Check `OPUS_GET_LOOKAHEAD`
equals 120. Feed the same float conversion to `opus_encode_float`
with 960 samples and an 80-byte limit, requiring exactly 80 bytes.
Write the packet and encoder final range after each success.

## Inputs

Use the verified [RFC 8251 archive](../README.md#reproduce). Take the
first 128 complete 20 ms frames of each original stereo `.dec` file
in vector order, downmixing each pair with floor((L + R) / 2).
Concatenate without resetting between files. Repeat independently with
the last 128 frames per file for a held-out stream. Each is 1,536 frames.
The input SHA-256 digests are
`9847d766be0a7eea447acebba41c5ece9e7d56f5174fb522667ff497173729a1`
and `d9a4a08385744dd04a3c75894e3c55a509b50239d2a32f037a01ce97c01a5431`.

A separate 512-frame stress stream contains silence, full-scale DC,
alternating extrema, impulses, two sinusoids and uniform noise. These
exercise bounds and interoperability. Their SNR is not a speech metric.

## Interoperability on Linux x86-64 hardware

The stock, contained and native decoders each accepted all 3,584 native
packets and all 3,072 stock packets. Every frame returned 960 samples.
All 6,656 stock and native final ranges agreed with their encoders.
The contained decoder's PCM16 matched stock on all 6,656 frames.
The native decoder differed by at most one PCM16 unit. To reproduce the
comparison, multiply floats by 32,768, round halves away from zero and
clip to signed PCM16. Duplicate the stock mono channel to stereo for
the first argument of Xiph's `opus_compare` and leave the second mono.

| Encoder | Stream | Frames | Native decoder PCM16 exact vs stock | Native vs stock decoder Q |
| --- | --- | ---: | ---: | ---: |
| Hirsel | First | 1,536 | 1,457 | 99.8% |
| Hirsel | Held out | 1,536 | 1,486 | 99.8% |
| Hirsel | Stress | 512 | 88 | 99.9% |
| Xiph | First | 1,536 | 1,456 | 99.8% |
| Xiph | Held out | 1,536 | 1,488 | 99.8% |

On the first stream, Linux CI bootstrap `f4c046c5` and the Apple
silicon arm64 VM (kit `48cc8750`) also encoded and decoded all 1,536
frames with zero funded bytes in the encode loop. Packet and range
files matched the Linux release run byte for byte. The packet SHA-256
was `e7e7a2814222cddb5927d658a6e85c0b3ef18490dc241fed7a25866d51da2bbd`.

## Reconstruction quality

Both encoders sent exactly 32 kbit/s including TOCs, with 120 samples
of lookahead. Decode each with stock libopus. Drop the first 120 output
samples and the last 120 input samples. Report 10 log10 of the ratio
of total input energy to total squared error before PCM16 rounding.
Also compare original and decoded PCM16 with the same Xiph tool.

| Stream | Hirsel SNR | Xiph SNR | Hirsel weighted error | Xiph weighted error |
| --- | ---: | ---: | ---: | ---: |
| First | 29.22 dB | 21.24 dB | 2.469803 | 1.600609 |
| Held out | 24.01 dB | 17.59 dB | 4.564000 | 3.243629 |

The first fixed allocation produced 16.18 dB on the first stream.
Moving up to 120 bits per frame to prominent residuals improved aggregate
SNR. Stock had lower Xiph weighted error on both streams. Both encoders
failed the strict Xiph reference-decoder threshold when comparing lossy
output to the original input. The synthetic stress stream scored
−0.37 dB for Hirsel and includes noise and a Nyquist tone outside the
coded bandwidth. These inputs already include decoded Opus material or
synthetic signals. Human listening and clean speech/music tests remain
pending. The separate RFC decoder gate uses the official bitstreams and
references without re-encoding them.

## Encoder process CPU on Linux x86-64 hardware

The first stream ran on CPU 8 of a shared i9-13900 with concurrent
Hirsel builds and load average 15.80. Use the Hirsel release kit
`1d231662e34fb7c7c19df2455bca38d506d19804` and stock 1.5.2 built
with Makefile.unix at -O2. Three interleaved pairs reversed order on
the second pair. Each run reproduced its encoder's packet and range
hashes. The figures include process startup, file I/O and PCM conversion,
amortized over 1,536 calls. They exclude decoding. Measure each process
with `taskset -c 8 perf stat -e task-clock,cpu_core/instructions/u,cpu_core/cycles/u`.

| Encoder | Median CPU µs/frame | Range µs/frame | Median user instructions/frame | Median user cycles/frame |
| --- | ---: | ---: | ---: | ---: |
| Hirsel | 71.7 | 65.6–77.8 | 853,401 | 248,284 |
| Stock libopus | 86.1 | 77.7–91.8 | 846,004 | 311,058 |

This is a fixed-profile encoder with fewer features than stock.
Process CPU on a shared host cannot establish a full game deadline.
