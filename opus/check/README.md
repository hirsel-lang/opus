# Decoder checks

Run `hirsel test . --all --frozen -j 4 --test-timeout 300` from the native
workspace. The 48 kHz port of Xiph 1.5.2 checks both output layouts for
all 64 code-zero configurations with all 256 two-byte prefixes, loss
bursts, 2.5 ms corrections and insufficient output. It includes the
upstream four-byte range sums for configurations 16 and 0, the
preselected seed 140441 packet, a deterministic length sweep, all 4,096
ordered configuration pairs and the 16,909,318-byte padding overflow case.
The repair law uses a packet with a stock-confirmed LBRR frame, checks
the repaired audio and range, decodes the arriving packet and tests the
next loss and restart.

## Independent comparison

Build `hirsel build check --frozen -o check-decoder` and run the executable
in a scratch directory with a nonempty `cases.bin`. It reads little-endian
records of payload size and duration (two u16 values), operation and output
channels (two u8 values), then exactly that many packet bytes. Operations
are 0 for normal decoding, 1 for concealment and 2 for FEC. Add 4 to reset
before a record. Changing output layout also starts a fresh stream.

The runner writes `decoded.bin` with two little-endian u32 values per case
(sample count per channel, final range), then interleaved signed PCM16
rounded from float and clipped. A zero count means refusal. The runner
checks zero-byte funding, finite PCM, a sentinel beyond the maximum packet
and the first output sample and previous range on refusal.

Use a separate Xiph 1.5.2 process with `opus_decode_float` and
`OPUS_GET_FINAL_RANGE`. Supply 5,760 frames for normal decoding, the
specified duration for concealment or FEC, and null input for concealment.
Compare acceptance, length and range per record. For the aggregate
`opus_compare -s` check, duplicate each mono sample and concatenate the
accepted PCM in record order. This aggregate score is a diagnostic.
Individual RFC streams have their own acceptance gate.

## Linux x86-64 hardware run

The deterministic `law_corrupt_corpus` reproduces the 10,000 reset cases
from seed 20261222. It covers every TOC at packet lengths one through
four, pseudorandom payloads, zero and all-one patterns and maximum-size
frames. The law checks the stock count and a rolling checksum over every
length and range. The independent run matched all 7,070 accepted and
2,930 refused cases, all lengths and all ranges. Of the accepted cases,
6,731 had identical PCM16, the worst sample differed by 11 units and the
aggregate score was 99.3%.

The separate 960-record run used synthetic 20 ms tones with SILK, hybrid,
restricted-lowdelay CELT, DTX, channel and bandwidth changes, forced TOC
changes, four-frame losses and FEC. Xiph and Hirsel agreed on every
length and range. 856 records had identical PCM16, the worst sample
differed by three units and the aggregate score was 99.2%. Neither run
encountered a bounds trap or panic. These finite checks do not prove
isolation for arbitrary input.
