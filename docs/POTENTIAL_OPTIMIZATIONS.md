# ts-32X v1.0.0 optimization audit

[README](../README.md) · [Technical notes](TECHNICAL.md) · [Retesting after a V8 update](#retesting-after-a-v8-update)

**17 December 2026 · Keep v1.0.0 unchanged.** None of the tested changes consistently reduced frame time across the two Virtua games. The measurements support neither the original 7–10 ms estimate nor the revised 2.5–5 ms estimate.

The SH-2 opcode table is the best candidate to retest after a relevant V8 update. In Virtua Fighter it saved 0.6 ms in the first experiment and tied the release in the second. Two copies of the unchanged release differed by 0.5 ms in that second experiment.

## Decisions

| Proposal | Recommendation | Evidence |
| --- | --- | --- |
| Replace SH-2 address errors with a flag checked after execution | Reject | Faulting instructions corrupted registers and fetched the wrong exception handler. |
| Replace the per-instruction `try/catch` with immediate alignment checks | Keep the current implementation | The careful rewrite matched the reference, but Virtua Fighter took 0.5 ms longer per frame in the first experiment. |
| Predecode SH-2 opcodes into one 64 KiB table | Retest after V8 changes | The replay hashes matched. The speedup varied between runs. |
| Replace big-endian `DataView` reads with byte shifts | Keep `DataView` | Manual assembly showed no consistent improvement. |
| Rewrite the Z80 generator | Defer | Suspended instructions depend on input replay. Reusing the saved instruction data alone did not improve timing. |
| Use Number arithmetic for more wide divisions | Keep the existing divider | The guarded shortcut passed arithmetic checks but showed no material speedup. |
| Cache the SH-2 cache control register (CCR) and command bits | Defer | Extra state to keep in sync brought little measurable benefit. |
| Skip idle interrupt updates or combine video writes | Preserve current behavior | Neither shortcut was benchmarked. Both can change the emulated machine’s behavior. |

## What was measured

The [v1.0.0 source](https://github.com/ZeroGlitchX/ts-32X/tree/v1.0.0/src) at `d76f108` matches the emulator source at `6ed3980`, the checkout used for this audit. All prototypes ran in isolated copies.

The timing tests ran minified ES2022 core bundles in headless Chrome 159.0.8154.58 on an AMD Ryzen 7 260 with Radeon 780M. Each page had its own emulator instance. Every pass loaded the same game-specific v1.0.0 state immediately before timing. The initial 120-frame warm-up was discarded. Three measured passes followed with the order reversed on alternating passes. Measurements include core execution and stereo audio drain, excluding save/load, rendering to the canvas and Web Audio scheduling. Both tables report milliseconds per emulated frame. Lower is better. The median and p95 columns give the median of the three run medians and the median of the three 95th percentiles, respectively. This is a small sample on one host.

The tests used the [documented gameplay windows](https://github.com/ZeroGlitchX/ts-32X/blob/v1.0.0/docs/TECHNICAL.md#milestone-4-measurements) with PWM enabled. Doom used frames 850–969, Virtua Fighter 980–1099 and Virtua Racing Deluxe 1500–1619. Compare each change with the reference in its own table. The original Milestone 4 results came from a separate run.

### SH-2 changes

| Game | Build | Three run medians | Median | p95 |
| --- | --- | --- | ---: | ---: |
| Virtua Fighter | v1.0.0 | 21.5, 21.4, 21.2 | 21.4 | 22.7 |
| Virtua Fighter | Immediate fault checks | 21.5, 21.9, 22.0 | 21.9 | 22.9 |
| Virtua Fighter | Opcode table | 21.7, 20.7, 20.8 | 20.8 | 22.5 |
| Virtua Fighter | Both | 21.2, 21.1, 21.3 | 21.2 | 22.5 |
| Virtua Racing Deluxe | v1.0.0 | 22.1, 22.2, 22.0 | 22.1 | 22.7 |
| Virtua Racing Deluxe | Immediate fault checks | 22.1, 22.0, 21.9 | 22.0 | 22.6 |
| Virtua Racing Deluxe | Opcode table | 22.0, 21.9, 22.0 | 22.0 | 22.6 |
| Virtua Racing Deluxe | Both | 22.0, 21.9, 22.1 | 22.0 | 22.5 |
| Doom | v1.0.0 | 14.2, 14.2, 14.0 | 14.2 | 14.5 |
| Doom | Immediate fault checks | 14.3, 14.2, 14.1 | 14.2 | 14.6 |
| Doom | Opcode table | 14.1, 14.0, 14.0 | 14.0 | 14.5 |
| Doom | Both | 14.0, 14.0, 13.9 | 14.0 | 14.4 |

### Repeat with a second unchanged build

| Game | Build | Three run medians | Median | p95 |
| --- | --- | --- | ---: | ---: |
| Virtua Fighter | v1.0.0 | 21.5, 21.5, 22.6 | 21.5 | 22.7 |
| Virtua Fighter | v1.0.0 repeat | 21.9, 22.0, 22.4 | 22.0 | 23.2 |
| Virtua Fighter | Opcode table | 20.8, 22.7, 21.5 | 21.5 | 22.9 |
| Virtua Fighter | Manual byte assembly | 21.6, 22.1, 22.7 | 22.1 | 22.8 |
| Virtua Fighter | Wide division shortcut | 21.5, 21.6, 21.5 | 21.5 | 22.8 |
| Virtua Fighter | Reuse Z80 origin | 22.0, 22.8, 22.5 | 22.5 | 23.3 |
| Virtua Fighter | Cached CCR and command bits | 21.8, 21.7, 21.1 | 21.7 | 22.5 |
| Virtua Racing Deluxe | v1.0.0 | 22.0, 21.9, 22.6 | 22.0 | 22.8 |
| Virtua Racing Deluxe | v1.0.0 repeat | 22.3, 22.5, 22.4 | 22.4 | 23.3 |
| Virtua Racing Deluxe | Opcode table | 21.8, 22.7, 22.2 | 22.2 | 22.8 |
| Virtua Racing Deluxe | Manual byte assembly | 22.3, 22.2, 22.5 | 22.3 | 22.8 |
| Virtua Racing Deluxe | Wide division shortcut | 22.5, 22.2, 22.3 | 22.3 | 22.8 |
| Virtua Racing Deluxe | Reuse Z80 origin | 22.6, 22.5, 22.6 | 22.6 | 23.1 |
| Virtua Racing Deluxe | Cached CCR and command bits | 22.0, 22.0, 21.9 | 22.0 | 22.4 |

The two unchanged controls give a sense of noise from run order, the JIT and system conditions. They do not establish a formal confidence interval. In the repeat, Virtua Fighter measured 21.5 and 22.0 ms on the identical builds. That spread alone is close to the first 0.6 ms apparent improvement. The repeated table median was 21.5 ms. A nominal 60 Hz frame allows 16.7 ms, including presentation. Relative to the first reference, Virtua Fighter needs about 4.7 ms less core time and Virtua Racing Deluxe needs about 5.4 ms less, before reserving any time for the display or audio scheduling.

## How the proposals held up

### SH-2 exceptions and `try/catch`

The proposed replacement for the [exception handler in `Sh2.step()`](https://github.com/ZeroGlitchX/ts-32X/blob/v1.0.0/src/mars/sh2.ts#L104) returned zero on a failed load and checked a fault flag at the end of the instruction. That allowed register writes before exception entry.

With `R1 = $0301` and `R2 = $BEEF`, opcode `$6215` leaves both registers unchanged in v1.0.0 when the load faults. The proposed flag changed them to `$0303` and `$0000`. With `VBR = $0400`, opcode `$4127` fetched vector 9 at `$0024` instead of `$0424`. Both paths recorded the same exception number. Counting exception entries alone misses this bug.

The tested alternative returns immediately on each misaligned operation, checks the PC before fetching, and keeps exceptional handling for faults during trap entry. For [MAC.W/L](https://github.com/ZeroGlitchX/ts-32X/blob/v1.0.0/src/mars/sh2.ts#L377), the first access and increment can already have happened when the second access fails. Guard each access in sequence. Prechecking both addresses at the top would change the reference behavior. Byte-sized TAS cannot have an alignment error.

### SH-2 opcode table

The prototype used one 65,536-byte table with 95 grouped handler IDs in the low seven bits and a delay-slot prohibition in bit 7. Unknown opcodes still take vector 4 or 6 according to context. Two distinct 65,536-entry byte arrays would need 128 KiB. The table dispatches on the fetched opcode value, so it does not cache emulated memory or require invalidation for self-modifying code. Keep the original fetch side effects and the timing of the actual instruction.

### Big-endian reads

The byte variant used precreated views to assemble general ROM, SDRAM and cache data reads. It left byte order, instruction fast fetch, cache line fills and device I/O untouched. [V8’s DataView engineering notes](https://v8.dev/blog/dataview) describe dedicated optimization for these reads. They give no guarantee about the machine instructions emitted for this application. Reversing the backing RAM in place also changes what snapshots and other bus clients see.

### Z80 generator

The clock budget is 59,736 T-states per NTSC frame. The [workload counters](#workload-counters) recorded 9,013 completed bus cycles per frame in Virtua Fighter and 13,488 in Virtua Racing Deluxe. The original estimate exceeded 50,000. These counters measure logical operations. A heap profile is needed to quantify actual allocations. The tested alternative reused the instruction-origin object, copied registers into a preallocated object, reused a growable input array and left the generator and save format intact. It did not show a reliable win. The full state machine and packed cycle encoding were not tested.

A hard limit of 32 inputs is unsafe. Forty DD prefixes followed by NOP yielded 41 cycles. The [Z80 decoder](https://github.com/ZeroGlitchX/ts-32X/blob/v1.0.0/src/z80.ts#L263) permits long prefix sequences. [SoundBus.restore](https://github.com/ZeroGlitchX/ts-32X/blob/v1.0.0/src/soundBus.ts#L216) requires the saved origin and all inputs to reconstruct a suspended instruction. A new state machine would need an explicit old-save reader or equivalent replay mechanism.

### Other changes

- **DIVU.** For a nonzero divisor and high word between −1,048,575 and 1,048,575, the reconstructed signed dividend is an exact integer below `2^52` in magnitude. Truncation is safe because a nonintegral quotient is at least `1 / abs(divisor)` from an integer, larger than the rounding error in this range. The truncated product and remainder are also exact integers. Keep the BigInt fallback and the existing overflow, saturation and completion rules. All 1,001,352 boundary and randomized comparisons against the existing divider matched, including flags and deadlines.
- **CCR and command bits.** The test cached both fields and restored them from the existing register bytes. Every covering write, reset, acknowledgement and state load must leave the mirror coherent.
- **Interrupts.** An idle step may have to clear the previous level. In Virtua Fighter roughly 185 calls per frame changed a nonzero request to zero. A cached fast path must preserve both level and vector, including after load. The experiments retained these calls.
- **32-bit video writes.** Preserve two bus reservations and the visibility of each word. A dedicated data path can still perform both subaccesses. Collapsing them to a single timing check risks changing contention and palette timing. Dedicated width-specific methods and merged writes were not tested.

## Workload counters

Separate instrumented runs used Node.js 22.22.1 with PWM enabled. Counts are rounded per-frame averages. The earlier milestone profile was taken before PWM. SH-2 step counts include DMA grants.

| Operation | Doom | Virtua Fighter | Virtua Racing Deluxe |
| --- | ---: | ---: | ---: |
| SH-2 steps | 267,885 | 522,865 | 494,166 |
| SH-2 opcode fetches | 267,762 | 522,680 | 493,739 |
| Command register queries | 0 | 522,865 | 494,166 |
| Non-fetch cache lookups | 0 | 85,872 | 57,569 |
| MAC instructions | 0 | 6,384 | 5,854 |
| MAC addresses in on-chip cache RAM | 0 | 7,696 | 11,680 |
| Wide divisions using BigInt | 24 | 401 | 592 |
| Framebuffer longword writes | 269 | 3 | 352 |
| Z80 instruction starts | 5,881 | 4,507 | 6,614 |
| Z80 completed bus cycles | 16,141 | 9,013 | 13,488 |

The command register is a frequent read, but a high count does not by itself indicate time that can be recovered. An extra branch or less favorable JIT code layout can offset the savings. The tiny number of 32-bit framebuffer writes in the Virtua Fighter window makes this a poor target for that scene.

## Regression checks

- The immediate alignment checks, opcode table and combined implementation matched v1.0.0 across all 65,536 opcodes, in and out of a delay slot, under six initial conditions. This covered aligned data, two mixed alignment patterns, a misaligned stack, odd PC and misaligned vector base. Each variant passed 786,432 comparisons covering registers, cycle counts, branch and interrupt state, exceptions and the ordered bus operations on a synthetic test bus.
- All seven variants passed the 228 local tests. Each loaded ten baseline snapshots and reproduced the immediate serialized state plus 120 frames of RGBA, stereo samples, SH-2 interrupt and exception events and final serialized state. These tests checked equivalence to the release using independent hashes. The usual replay test alone checks whether one build repeats its own behavior.
- The immediate alignment checks and opcode table each separately matched the reference across all 3,982 frames from the startup handshake through the documented gameplay sequences. Doom ran for 970 frames, Virtua Fighter for 1,251 and Virtua Racing Deluxe for 1,761. Hashes covered complete video and audio streams, processor events with clocks and PCs, and final snapshots.

Matching the current emulator does not establish hardware accuracy. Other registers, game inputs, BIOS startup, v1 legacy saves, different browsers and sustained play can still expose regressions.

## Chrome CPU profile

The Chrome DevTools CPU profiler sampled the browser renderer directly at a requested 500 µs interval. A separate unminified build preserved readable function names. Each game ran a 120-frame warm-up, restored the starting state, then ran the same 120 gameplay frames with profiling enabled. The timings above came from separate runs without this instrumentation.

| Game | Samples | ShPair.sync | Sh2.execute | ShSide.read |
| --- | ---: | ---: | ---: | ---: |
| Virtua Fighter | 4,805 | 34.9% | 16.7% | 8.7% |
| Virtua Racing Deluxe | 4,523 | 33.9% | 16.5% | 4.9% |
| Doom | 3,062 | 17.9% | 11.5% | 13.8% |

These are shares of samples attributed to individual functions. Inlining can charge work from callees to their callers. For example, `Sh2.execute` includes instruction execution along with decoding. None of these percentages predicts how much a rewrite will save.

The most useful follow-up is to separate the costs within [the SH-2 scheduling loop](https://github.com/ZeroGlitchX/ts-32X/blob/v1.0.0/src/mars/processors.ts#L40), especially per-step work that can be skipped while still servicing every device event in order. Retain instruction-level interleaving. Prior 16- and 32-cycle batching changed both audio and interrupt order by frame 22 in Virtua Fighter.

## Retesting after a V8 update

Revisit this decision when V8 release notes describe changes to optimizing compilers, exception handling, switch dispatch, typed arrays, `DataView` or generators. Start with the unchanged emulator so any benefit from the browser upgrade is visible on its own.

1. **Record the environment.** Note the Chrome and V8 versions, CPU, operating system, source commit and build settings. Where possible, run the same release on both browser versions on the same machine.
2. **Repeat the timing experiment.** Use the same three gameplay windows, PWM settings and inputs. Benchmark two identical reference builds alongside one change at a time. Repeat with fresh browser launches, alternate the order, discard warm-up frames and report the individual medians and p95s.
3. **Measure real playback.** Check the canvas, Web Audio queue and pitch during sustained gameplay. Profile the Chrome renderer separately so profiling overhead stays out of the timing results.
4. **Verify behavior independently.** Compare video, stereo samples, interrupt order, clocks, PCs and final state against v1.0.0. Exercise faulting instructions, delay slots, [older save states](TECHNICAL.md#32x-snapshots) and mid-instruction restores.
5. **Decide whether to adopt the change.** Look for repeatable improvements in median and slow frames that exceed the spread between unchanged builds. Retain the current code if the results are inconclusive or any reference behavior changes.

The development workspace includes `scripts/mars-timing.mjs`, `scripts/mars-profile.mjs` and `scripts/mars-replay.mjs`. These local tools cover the gameplay windows, operation counts and save/load determinism. The alternating runs, duplicate controls and comparisons between builds used separate experimental harnesses. See the [Milestone 4 measurements](TECHNICAL.md#milestone-4-measurements) for the original workloads and timing commands.
