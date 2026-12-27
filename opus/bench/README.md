# Decoder CPU sample

The input in [packets.hirsel](packets.hirsel) is the first eight 80-byte
hybrid packets from Xiph Opus 1.5.2, 48 kHz mono, 20 ms, 32 kbit/s CBR.
The encoder used VoIP, a voice signal, full bandwidth, FEC, 20% expected
loss and DTX. Input sample t was signed PCM16 truncated from
`10000*sin(.047*t) + 3000*cos(.011*t)`. The concatenated packet bytes
have SHA-256 `5f81d058f8698040c262818c378cd1f2b1d6e96b3484c3ace38c522bce89ce1a`.

Each run decodes the eight packets 1,024 times, preserving one decoder
and collecting the bits of float sample 480 from every call. The native
and contained programs use `bound bytes 0` around the loop. The comparison
uses a separate stock process with one `opus_decoder_create(48000, 1, ...)`
before the loop and `opus_decode_float` with capacity 960 and FEC off.
Linker wrappers count calls to malloc, calloc and realloc during that loop.

## Build

From the repository root, stage the contained benchmark outside the
checkout so both shipping package manifests remain unchanged.

```sh
set -eu
work=$(mktemp -d)
(cd opus && hirsel build bench --release --frozen -o native-bench)
mv opus/native-bench "$work/"
cp opus_native.hirsel native.hirsel "$work/"
cp -R native scripts/bench_contained "$work/"
cp opus/bench/packets.hirsel "$work/bench_contained/"
sed -e 's/members: .*/members: ["bench_contained"],/' \
    -e '/tests: Some(Tests(/,/^        )),/d' hirsel.hdata > "$work/hirsel.hdata"
cd "$work"
hirsel lock .
hirsel build bench_contained --release --frozen -o contained-bench
```

## Linux x86-64 hardware, 27 December 2026

The same eight packets and 8,192 calls on an i9-13900 performance core.
Stock is Xiph 1.5.2 at -O3 with its default run-time CPU detection. Seven
interleaved pairs on a shared host at load average 5, divided by 8,192:

| Decoder | Median CPU µs/frame | Range µs/frame | User instructions/frame | Median user cycles/frame |
| --- | ---: | ---: | ---: | ---: |
| Native Hirsel | 18.5 | 17.9–19.9 | 332,800 | 80,700 |
| Stock libopus | 16.6 | 16.5–17.4 | 297,800 | 73,800 |

The seven native runs returned checksum 15137821009302, as before. Stock
returned 15137821010327 because its SSE sums round in another order than
the scalar build below. The sections below are records of older versions.

## Linux x86-64 hardware, 22 December 2026

Intel Core i9-13900, CPU 8, shared build host with load average 20.75
and several concurrent Hirsel jobs. Hirsel release kit
`0b8f5daedc82c2fb9616582ef793f1c7395840ad`, contained 1.2.4 and stock
Xiph 1.5.2 built with Makefile.unix at -O2. Three interleaved process
runs per arm with `perf stat` task-clock and user instructions. The
reported CPU times include setup amortized over 8,192 calls.

| Decoder | Median CPU µs/frame | Range µs/frame | User instructions/frame | Decode allocation |
| --- | ---: | ---: | ---: | --- |
| Native Hirsel | 222.6 | 194.4–224.2 | 2,420,034 | 0 funded bytes |
| Contained opus_native | 63.7 | 50.7–63.9 | 495,969 | 0 funded bytes |
| Stock libopus | 36.2 | 29.0–41.5 | 316,664 | 0 allocator calls |

All nine runs returned checksum 15137821009302. The funding check covers
Hirsel allocations. It does not instrument the allocator inside WebAssembly.
This sample measures decoder CPU on synthetic input. Wall-clock tails,
real speech, one encoder plus six decoders, Apple silicon and listening
were outside this first sample.

## Optimization run on Linux x86-64 hardware

The first sample above motivated a matched comparison. From the native
workspace, capture the release profile separately from timed runs.

```sh
hirsel prof run bench --release --out opus.hprof
hirsel prof top opus.hprof --limit 40
hirsel prof costs opus.hprof --limit 80
hirsel prof annotate opus.hprof hirsel.ai/opus@0/opus/fft --code
```

With kit `1cedc5c1`, the before and after runs collected 798 and 1,021
user samples respectively with none lost. The table shows each function's
share of sampled cycles in its own instructions. A removed helper's work
can move into its caller. The percentages describe different totals.

| Function | Before | After |
| --- | ---: | ---: |
| FFT | 26.83% | 16.62% |
| Cosine lookup | 12.80% | removed |
| Permutation | 4.92% | folded into inverse transform |
| SILK synthesis | 6.76% | 11.80% |
| Resampling | 6.18% | 5.77% |
| Rewhitening | 3.79% | 4.18% |
| History selection | 2.06% | removed |

The cost report identified missed inlining at both FFT calls to
`cosine` on the indexed table read. The disassembly also repeated
`480 / span` inside the stage. Specializing the 5, 3 and 2 input stages
lets each use direct roots and a short permutation table. SILK now
stages contiguous predictor history in idle resampler storage. The
16-to-48 kHz path shares input samples between its three FIR phases.

On 22 December 2026 both native arms used this benchmark driver, release
kit `644445ef5a110597f627c24c6eda8834fb5d4807`, and the same CPU 6 on
an i9-13900. Before uses the library at `e00db630`. The two reference
executables are unchanged from the first sample. The host ran concurrent
Hirsel builds and tests at load average 14.90. Interleave three native
pairs and two reference pairs, reversing order on the second pair.
Use `taskset -c 6 perf stat -e task-clock,cpu_core/instructions/u,cpu_core/cycles/u`
on each binary and divide process totals by 8,192.

| Decoder | Median CPU µs/frame | Range µs/frame | Median user instructions/frame | Median user cycles/frame |
| --- | ---: | ---: | ---: | ---: |
| Native before | 125.0 | 115.9–127.0 | 2,170,343 | 453,369 |
| Native after | 75.4 | 71.5–85.3 | 1,249,376 | 272,655 |
| Contained opus_native | 36.8 | 34.4–39.2 | 495,969 | 131,719 |
| Stock libopus | 22.5 | 22.2–22.7 | 316,664 | 82,515 |

All ten runs returned checksum 15137821009302 and zero funded bytes
or zero stock allocator calls. The matched native change removed 42.4%
of user instructions and 39.9% of median user cycles. Different hosts,
drivers and kits prevent attributing the entire change from the original
222.6 µs to this patch. Native still takes about twice the contained
decoder's CPU time on this input.

## Six-stream decoder deadline

Run `native-bench --deadline` on a quiet core. Each of 1,024 back-to-back
blocks advances six mono histories by 960 samples each. For stream j
and block i use packet (i + j) mod 8. In each 64-block period conceal
slots 14–17, call recover before normal decoding at 19 and substitute
the one-byte DTX packet `78` at 48–52. Charge both calls at slot 19.
This exercises the FEC request path without assuming every packet has
recovery data. The direct loop shares one scratch area and enforces
zero funded bytes. It fails on any block taking 20 ms or longer.

For the isolated measurement, start six [workers](../worker/README.md),
each with its own scratch and one reset DTX request before timing. Use the
same schedule via unbuffered pipes, serially writing one request and
reading its entire 3,848-byte reply before the next. Include the timing
driver, transport and process scheduling in the monotonic wall time.
Linux used a 256 MiB data segment limit per child and pinned the driver
and children to one logical CPU. Worker startup is outside this timing.

| Platform | Direct mean / max ms | Isolated mean / max ms | Blocks ≥20 ms |
| --- | ---: | ---: | ---: |
| Linux x86-64 i9-13900, CPU 1 | 0.413 / 1.220 | 0.472 / 1.166 | 0 / 2,048 |
| Linux x86-64 EPYC 7401P, CPU 1 | 0.800 / 2.407 | 1.198 / 4.145 | 0 / 2,048 |
| macOS arm64 M4 Max VM | 0.423 / 1.153 | 0.614 / 1.218 | 0 / 2,048 |

Each run made 6,240 timed calls with sample checksum 11573189093424.
Isolated EPYC p50/p95/p99 were 1.100/1.919/2.251 ms. A second isolated
VM run for percentiles gave 0.607/0.630/1.170 ms, mean 0.613 ms,
maximum 1.204 ms and zero misses in another 1,024 blocks.

These are headless smoke measurements. Both Linux hardware hosts ran
concurrent Hirsel builds (load averages 7.32 and 13.29). The selected
i9 CPU was idle at sampling. The EPYC sibling was 93% idle during
measurement. The VM used kit `48cc8750` with SSH and system jobs at
load below 1. The Linux hosts were shared. Repeat on quiet hardware,
including physical Apple silicon, with the encoder and real speech
before making a full game deadline claim. No mixer, device or listening
test was involved.

## Live voice

From the pure workspace build `hirsel build bench --release --frozen -o voice-run`
and run `./voice-run --voice`. This checks the little-endian f32 interface,
including a route interleaved with unrelated speech, a soft ending,
48 zero frames, DTX refresh, restart, refusal and resumed speech.
It compares the active packets to an isolated float-list encoder and checks
reconstruction after the 120-sample delay. Capture, playout and the timed
batches use zero byte funding.

For the independent playout comparison, use the eight hybrid packets
above and stock libopus 1.4 with a mono 48 kHz decoder. Starting at packet
zero, decode 0, request FEC from 2, play 2, conceal twice, play 5, conceal
while waiting, play late 6, play 7, then play the one-byte DTX packet 78
(hex). Compare the final range and eight PCM probes per step. Replay after
reset with invalid packets interleaved. The reference samples are
`round(32768 * pcm[125 + 119 * i])` for i from 0 to 7.

For CELT, `low_delay()` holds packets 0, 1 and 4 from the same input
formula, stock 1.4 restricted low delay, 32 kbit/s CBR and default
complexity. After reset play 0 and 1, conceal, request FEC from 4, then
play 4. Use stock 1.6.1 for this decode sequence. The CELT request is
concealment. Stock 1.4 and 1.6.1 predict different energies on the first
packet following that burst. Its RMS is 0.20032 and 0.07372 respectively.
The check uses exact ranges, errors below four PCM16 units for hybrid and
ordinary CELT probes, and relative RMS error below 0.3% for CELT loss and
the first returning packet, where floating-point LPC differences accumulate.

The timed run encodes one active microphone and plays six different
pre-encoded synthetic talkers per 20 ms block. Every ten blocks all six
lose two adjacent frames. The first uses PLC and the second requests
repair from the next CELT packet. All 1,200 losses use PLC. Reset the
six histories at each repeat of the 40-frame recording. Packet generation,
network queues, mixing and devices are outside the clock.

On Linux x86-64, a Ryzen 9 9950X VM pinned to one vCPU with release kit
`d398c3a344` measured 1,000 blocks, 0.362 ms mean, 0.646 ms mean on loss
blocks, 1.064 ms p99, 1.249 ms maximum and zero 20 ms misses.
The mean encode cost was 0.049 ms. This is a timing sample on synthetic
input, with no listening or device measurements.

## Stereo streams

Build the same executable and run `./voice-run --stereo > stereo.bin`.
This mode checks the application matrix, mono voice vectors, invalid
sample and buffer refusals, reset, stereo signal delay and two interleaved
tracks. Both lanes share one encode scratch and one decode scratch.
The encoder and decoder run with zero byte funding. The test seeks to
five positions on each track by resetting, warming with two preceding
packets and comparing the target's entire PCM to continuous playback.

Each of the 192 little-endian records contains a u32 final range, a
160-byte packet, 7,680 input bytes and 7,680 decoded bytes. PCM is
interleaved stereo f32 at 48 kHz. Records alternate tracks 0 and 1.
Keep a stock stereo decoder per track and feed one packet per call to
`opus_decode_float` with capacity 960 and FEC off. Check 960 samples,
`OPUS_GET_FINAL_RANGE` and every decoded sample. Inputs are diagnostic
sine waves, silence, isolated impulses, single-channel, correlated and
opposite-polarity signals, DC and deterministic noise.

On x86-64 Linux, stock libopus 1.4 agreed on all 192 lengths and ranges.
The maximum absolute difference from the Hirsel decoder over all 368,640
values was 0.043 PCM16 units before rounding. The left and right impulse
peaks were delayed by 120 samples. On the first 16 diagnostic frames
per track, comparing each input channel to stock output from sample 120
of each frame gave 32.35–35.10 dB SNR after delay compensation. These
measurements do not assess perceptual quality on program material.

## Mono packet loss

Run `hirsel build bench --release --frozen -o voice-run` and
`./voice-run --voice-plc`. The encoder prepares 120 mono blocks of 960
samples at 48 kHz. A 180 Hz sine at 0.35 peak plays uninterrupted for 24
blocks, then loses every third packet for 48 blocks. Two bursts drop
three and seven packets. Blocks 90–113 contain digital silence, with
losses at the start of DTX and twelve blocks later. The tone resumes
at block 114. Recovery measures the first active packet after each gap
or DTX. Speech excludes those packets and the uninterrupted prefix.

Each pass starts from reset. The first pass checks every PCM word and
final range via a rolling checksum. The next 80 time only
`decode_voice` inside a zero-byte bound. Both arms use standard
`VoiceLost`, including pitch search, LPC prediction, decay, overlap
and the transition to noise. No packet generation runs inside the clock.

On 26 December 2026 the same driver ran on the scalar decoder at
`937307fe02dbc0ff27c226b8ff7acbddae544a53` and the optimized decoder.
Both used release kit `aed49aceb2`. Each column gives the median of
five process means in µs/block from interleaved A/B pairs on shared
Linux i9-13900 hosts. Run 1 used CPU 11. Run 2 used CPU 4 on a
second host where load varied during the pairs.

| Class | Calls/run | 1 before | 1 after | 2 before | 2 after |
| --- | ---: | ---: | ---: | ---: | ---: |
| No gaps | 1,920 | 30.37 | 30.08 | 60.22 | 62.47 |
| Speech | 2,160 | 30.40 | 30.02 | 61.69 | 63.65 |
| Single loss | 1,280 | 82.55 | 43.80 | 186.85 | 83.99 |
| Burst loss | 800 | 44.73 | 24.71 | 97.79 | 41.76 |
| Loss after silence | 160 | 75.50 | 17.68 | 149.36 | 38.40 |
| DTX | 1,440 | 35.51 | 16.28 | 65.08 | 31.15 |
| Recovery | 1,520 | 30.42 | 30.13 | 63.12 | 64.12 |
| Encoded silence and refresh | 320 | 46.81 | 46.79 | 82.08 | 84.68 |

Single loss ranged from 43.76 to 45.69 µs in run 1 and 55.63 to
87.07 µs in run 2. Only the first median met 73 µs. Both exceeded
speech. All checksums were 2302384413. On CPU 11, `perf stat` recorded
10,062,610,681 → 6,484,980,932 median user instructions and
400.3 → 294.7 ms task-clock per process, including encoding, warmup
and reporting. Separate `hirsel prof exec` captures with `--mem=exact`
found 28 allocations totaling 18,800 bytes per arm for fixtures,
buffers and reporting, zero in decode and zero dropped memory records.

The `voice_loss_playout` law checks full PCM against the scalar decoder
for one to eight missed blocks, including late delivery and CELT FEC
fallback. The separate `--voice` stock probes cover hybrid and CELT.
Synthetic input and bit comparisons do not measure listening quality.

### Standard PLC follow-up, 26 December 2026

The unchanged `--voice-plc` workload ran against
`ced1e4b44b7c4909c7d8aab32f53dcf98256854c` and this revision. Both
used release kit `fc70561a6a` on CPU 11 of the same shared Linux
i9-13900. Values are median µs/block across five interleaved A/B
pairs, with the same class counts as above.

| Class | ced1e4b4 | Optimized |
| --- | ---: | ---: |
| No gaps | 31.645 | 30.396 |
| Speech | 31.570 | 30.345 |
| Single loss | 46.068 | 28.353 |
| Burst loss | 26.170 | 13.684 |
| Loss after silence | 18.461 | 18.132 |
| DTX | 17.083 | 15.295 |
| Recovery | 31.721 | 30.194 |
| Encoded silence and refresh | 49.328 | 47.641 |

CPU samples pointed to correlation and extrapolation. The tone often
stopped LPC estimation after one tap. The decoder now computes lags in
groups as needed, reuses samples across adjacent correlations and skips
zero taps when the result is bit-preserving. Single CELT frames without
a mode change save only CELT state for rollback. Standard `VoiceLost`
beat speech in all five pairs (28.333–28.359 vs 30.266–30.443 µs).
There is no alternate playout policy. Signals requiring higher-order
prediction still run the full filter and may cost more than speech.

Median whole-process user instructions fell from 6,485,193,481 to
5,899,212,135 and task-clock from 310.17 to 266.50 ms. All ten runs
returned checksum 2302384413 and zero funded bytes. Separate exact
memory profiles found 28 allocations and 18,800 bytes per arm outside
decode, with zero dropped records. The stock six-stream `--voice` run
returned checksum 12454587331075 with zero misses and zero funded bytes.
The focused law also compares stereo split and joined frames through
120, 240, 480 and 960 samples of consecutive loss, recovery and reset.
