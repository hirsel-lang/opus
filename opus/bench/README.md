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
remain unmeasured.
