# Offline decoder worker

Use one child per stream to keep a decoder fault outside the caller's
address space. The worker has only Stdin and Stdout grants. The OS launcher
provides process isolation. A direct call to the library has neither
that boundary nor a watchdog.

## Protocol

Feed the [decoder check records](../check/README.md) on stdin. All fields
are little endian. Each request consists of a u16 packet length, a u16
duration in 48 kHz frames per channel for loss or FEC, a u8 operation, a
u8 output channel count (1 or 2), and exactly the declared packet bytes.
Use 0 for decode, 1 for concealment with zero packet bytes or 2 for FEC.
Add 4 for reset before the operation. Changing layout also resets state.

Read a u32 frame count per channel and a u32 final range, then interleaved
**f32** samples. Zero frames means refusal, with no samples. EOF between
records exits cleanly. Bad controls or truncation exit 65, a funding
failure exits 70 and an I/O error exits 74.

The worker reserves one decoder and scratch area, a 65,541-byte input
window, 11,520 floats and a 46,088-byte reply. The decoder and reply
assembly run with zero byte funding. The 16 MiB Hirsel root limit covers
funded allocations. System mappings, runtime stack and transport are
separate. The worker protocol caps packets at 65,535 bytes, including
padding. The library's multi-megabyte padding tests call it directly.

## Reproduce the boundary

Build from the native workspace with
`hirsel build worker --release --frozen -o opus-worker`. Resolve the
binary's absolute path before launch. The examples below use offline
synthetic files for stdin and stdout. Use dedicated pipes for interactive
tests, close all other file descriptors, discard stderr, clear the
environment and disable core dumps.

Linux x86-64 on the tested glibc layout requires unprivileged user
namespaces and bubblewrap. The executable, loader and libc are read-only.
No host working tree, home, devices or network interfaces are passed in.

```sh
prlimit --as=268435456 --core=0 -- \
  bwrap --unshare-all --unshare-user --disable-userns --cap-drop ALL \
    --die-with-parent --new-session --clearenv \
    --ro-bind /lib64/ld-linux-x86-64.so.2 /lib64/ld-linux-x86-64.so.2 \
    --ro-bind /usr/lib/x86_64-linux-gnu/libc.so.6 /lib/x86_64-linux-gnu/libc.so.6 \
    --ro-bind "$PWD/opus-worker" /codec /codec \
    < cases.bin > replies.bin
```

On macOS arm64 the [profile](decoder.sb) denies by default and allows the
worker and system dynamic loader support. This test uses the host's
`sandbox-exec` facility. Availability on a shipping target needs a separate
check. Refuse to launch if the OS sandbox is unavailable.

```sh
ulimit -c 0
env -i /usr/bin/sandbox-exec -D WORKER="$PWD/opus-worker" \
  -f worker/decoder.sb "$PWD/opus-worker" < cases.bin > replies.bin
```

## What the tests establish

On Linux x86-64 hardware and an Apple M4 Max arm64 VM the two isolated
workers produced byte-identical replies across all 10,960
[comparison cases](../check/README.md). The outside Xiph 1.5.2 process
agreed on every acceptance decision, frame count and range. Rounding
and clipping replies to PCM16 gave the following results on both targets.

| Input | Accepted | Refused | PCM16 identical to stock | Worst absolute PCM16 delta | Aggregate Q |
| --- | ---: | ---: | ---: | ---: | ---: |
| Corrupt and reset | 7,070 | 2,930 | 6,731 | 11 | 99.3% |
| Transitions and repair | 960 | 0 | 856 | 3 | 99.2% |

On both systems the pipe driver also checked a truncated header, a
truncated payload, operation 3 and channel count 3. Each child exited 65
with no output. A 65,535-byte padded DTX packet returned 960 frames.
A stereo request for packet `e7 30` (48 empty 2.5 ms frames) filled the
maximum reply. After one child exited on invalid controls, a sibling
still returned the same full reply. The test reader rejected truncated,
oversized, wrong-count and NaN replies. This last test used a 256 MiB
address-space cap on Linux. See [timings](../bench/README.md) for pipe
round trips with six children.

## Limits of this evidence

The child cannot certify its own output after a compiler fault. A host
must independently validate frame counts against the scheduled request,
cap reads before multiplying by channels, check finite samples and keep
one request in flight per stream. Enforce an absolute deadline on both
pipe directions away from the render thread. Discard partial or late
output, retire the failed stream epoch and reap the child on timeout,
malformed reply or exit. Use a fresh child for a new trust boundary.

The offline driver exercised functional equivalence and separate
address spaces. It does not ship a host supervisor, enforce a Darwin
process memory ceiling or establish production parity with the contained
WebAssembly modules. Live traffic stays on the contained codecs.
