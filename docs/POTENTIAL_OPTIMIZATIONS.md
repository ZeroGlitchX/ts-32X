# ts-32X performance and optimization audit

[README](../README.md) · [Technical notes](TECHNICAL.md) · [6.0 baseline](#milestone-60-performance-baseline) · [6.1 countdowns](#milestone-61-sh-2-countdown-loops) · [6.2 interrupts and polling](#milestone-62-sh-2-interrupts-and-polling) · [6.3 cartridge fetches](#milestone-63-sh-2-cartridge-fetches) · [6.4 Mode 5](#milestone-64-mode-5-tile-rows) · [Retesting after a V8 update](#retesting-after-a-v8-update)

## v1.1.0 performance baseline

Use [v1.1.0](https://github.com/ZeroGlitchX/ts-32X/tree/v1.1.0) as the control for new measurements. It combines the 6.2 SH-2 changes, 6.4 tile-row renderer and [FM and playback corrections](TECHNICAL.md#live-audio). The 6.3 cartridge fetch prototype stays experimental. The standalone HTML is 251,298 bytes with SHA-256 `f2c02b241fa1ff190f4b0493d1f97f4763ff84c2759145991ce59b62873be17f`.

The [comparison procedure](#repeat-in-the-development-workspace) now defaults to the tagged v1.1.0 core and its own replay data. Record both guest speed and Web Audio rate. A playback multiplier of 1.0 can coexist with slower gameplay. Compare frame medians and slow frames against duplicate controls on the same host.

## Earlier experiments

The Milestone 6 reports below use v1.0.0 as their original reference. Their audio hashes predate the FM correction.

**19 December 2026** · [Milestone 6.4](#milestone-64-mode-5-tile-rows) reduced Mode 5 drawing time by 31–38% in paired measurements. The performance branch now uses tile-row decoding on top of 6.2. The 6.3 cartridge experiment remains separate.

**19 December 2026** · [Milestone 6.3](#milestone-63-sh-2-cartridge-fetches) tested direct SH-2 opcode reads from cartridge ROM. The prototype saved CPU time in Doom. Both standalone Virtua Fighter checks favored 6.2, which stayed the default through 6.3.

**19 December 2026** · [Milestone 6.2](#milestone-62-sh-2-interrupts-and-polling) compared interrupt and polling changes on their own and with countdowns. The performance branch combines both improvements. Typical and slow frames improved in both Virtua games relative to v1.0.0. Doom stayed within budget.

**19 December 2026** · [Milestone 6.1](#milestone-61-sh-2-countdown-loops) tested SH-2 countdown loops against the [6.0 reference](#milestone-60-performance-baseline). The prototype improved median frame time in both Virtua games. Mixed results on slow frames kept it experimental. The measurements from 17 December cover the original proposals.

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
| Skip idle interrupt updates or combine video writes | See [6.2](#milestone-62-sh-2-interrupts-and-polling) for interrupts | The original audit deferred both. Video writes remain separate. |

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

## Milestone 6.0 performance baseline

**19 December 2026** · The [v1.0.0 release](https://github.com/ZeroGlitchX/ts-32X/tree/v1.0.0) at `d76f108` and the development checkout at `ae67ed4` have the same `src/` tree (`0928c324`). Compiling each from source produced identical minified core bundles. The emulator, save format and player are unchanged. Both strict TypeScript checks and all 228 local tests passed.

### Reference playback

The [gameplay inputs](TECHNICAL.md#gameplay-checks) start at frame zero immediately after the built-in handshake. The reference uses the tagged source, both processors, PWM and 48 kHz stereo. Each line below covers every frame from zero through the last listed frame, inclusive. The timing window is a separate 120-frame sample within that run.

| Game | Full run | Timing window | SH-2 entries in full run | Stereo pairs in window |
| --- | ---: | ---: | ---: | ---: |
| Doom | 0–969 | 850–969 | 119,603 | 96,124 |
| Virtua Fighter | 0–1,250 | 980–1,099 | 230,199 | 96,124 |
| Virtua Racing Deluxe | 0–1,760 | 1,500–1,619 | 0 | 96,123 |

Across 3,982 frames, the working build matched the reference on every RGBA image and stereo Float32 block. Each frame also matched on video dimensions, tick, sample count, main clock and PC, both SH-2 clocks, waits, PCs, cycle counts and instruction counts. The trace compares each interrupt or exception in order by processor, SH-2 clock, vector, PC and level. There were 349,802 entries in all. The checker rejected separate changes to expected events, PCM, timing and pixels on Virtua Fighter frames 980, 981, 982 and 983 respectively.

The [ten save cases](TECHNICAL.md#32x-snapshots) advance 5.13 ms into the first listed frame. For each game, the working build reproduced the checkpoint, the next 120 frames and the final state. Loading the release checkpoint produced an identical immediate re-save and the same 120-frame sequence again. This covers NTSC, NTSC-J and PAL using version 2 snapshots and built-in startup. The baseline measures agreement with the release. Hardware accuracy still needs independent evidence.

Two independent checksums per game allow comparison from other harnesses. These use Node.js 22.22.1 on Linux x64.

- For each frame, hash the raw RGBA bytes, the drained interleaved little-endian Float32 stereo samples and the ordered SH-2 events separately with SHA-256. Encode events as one flat JSON array of integers without spaces, in UTF-8. Append five integers for each call to [Sh2.enter](../src/mars/sh2.ts) in order of arrival. Use processor (master 0, slave 1), the side’s `next` clock, vector, PC and level (default 0). An empty frame hashes `[]`.
- For the stream hash, concatenate the three raw 32-byte digests per frame in that order, then hash the full sequence with SHA-256. For the snapshot hash, use the complete `saveState()` bytes immediately after draining the final frame.

| Game | SHA-256 input | Digest |
| --- | --- | --- |
| Doom | Stream | `3cdac7debf63dca058b78dda414b5218d080cb1fb39d7a64e1cb870837a4743e` |
| Doom | Snapshot | `323262fde362e4f56cd2149987e5e2475617fa17f2bd02286a9369a2d95c4836` |
| Virtua Fighter | Stream | `ca133972453c6fec647a2ecdc71f396ffd616ad79f0267462940e9d71eb0fe53` |
| Virtua Fighter | Snapshot | `482fbf285337ce88bd38408c3c2f2cce80f5fea18718667e48e030fdb8c1bb27` |
| Virtua Racing Deluxe | Stream | `f0df73f45e8bf65f9a10e6cc37338bd6c7afcb94d1eff1d6eee1516c306d398e` |
| Virtua Racing Deluxe | Snapshot | `e0771e3b9bd8fa6059c459380598ddfc7baa37fdac5c06e8ba625b913ec43edc` |

### Browser controls

The runs used headless Chrome 159.0.8154.58 (V8 15.9.128.52), Linux x64 and a Ryzen 7 260 with Radeon 780M. TypeScript 5.9.3 and esbuild 0.28.2 produced a minified ES2022 bundle. Before timing, a separate offline Chrome run matched every RGBA and stereo PCM block from Node across all 360 sampled frames.

**Compare whole states in the same engine.** The Virtua Racing Deluxe window ended with a one-unit difference in the least significant bit of three Float64 values in [YM2612 feedback history](../src/ym2612.ts) between Node and Chrome. All other payload bytes matched. The checksum changed accordingly. The final window snapshots for Doom and Virtua Fighter matched across engines. Every timed run must match the complete Chrome release state for its window. The Node comparisons use the complete Node release state. No fields are masked or rounded.

A and B are identical copies of the tagged build. Each of three fresh Chrome launches ran both copies in separate offline pages, in A/B, B/A and A/B order. Each page loaded the release checkpoint, warmed up for 120 frames, restored the checkpoint and repeated the same inputs. The clock covers `runFrame()` and `audio.drain()`. Input, loading, verification, canvas presentation, Web Audio and tracing are outside the timed interval. Times below are milliseconds per emulated frame. Each run uses the 60th and 114th sorted times for median and p95. The final columns report the median of each series.

| Game | Control | Run medians | Run p95s | Median | p95 |
| --- | :---: | ---: | ---: | ---: | ---: |
| Doom | A | 14.9, 15.4, 14.3 | 15.4, 15.9, 14.7 | 14.9 | 15.4 |
| Doom | B | 14.5, 15.1, 14.4 | 15.4, 15.6, 14.9 | 14.5 | 15.4 |
| Virtua Fighter | A | 22.7, 22.4, 21.5 | 24.0, 24.5, 22.9 | 22.4 | 24.0 |
| Virtua Fighter | B | 23.2, 22.7, 23.3 | 24.2, 23.8, 24.0 | 23.2 | 24.0 |
| Virtua Racing Deluxe | A | 23.2, 22.8, 22.5 | 24.1, 23.6, 23.4 | 22.8 | 23.6 |
| Virtua Racing Deluxe | B | 23.1, 22.6, 23.5 | 24.0, 23.2, 24.7 | 23.1 | 24.0 |

Doom stayed under the 16.7 ms frame budget. Both Virtua games exceeded it before presentation. The two identical controls differed by 0.8 ms on the Virtua Fighter summary median and by 1.8 ms in the last pair alone. These three launches illustrate run-to-run variation on this host. Repeat small apparent gains with more launches and a reversed order.

### Standalone playback

Each offline Chrome session opened the single-file player and loaded one local cartridge. The host ran its normal Canvas 2D and Web Audio paths. After the warm-up shown below, the probe measured 240 audio submissions. Speed is the duration of the emulated audio produced per second of wall time. FPS counts canvas updates, including repeated images. Rate is the median Web Audio playback multiplier. The callback times include presentation and audio scheduling. The player can process a varying amount of guest time per callback, so these are separate from the fixed-frame measurements above.

| Game | Warm-up blocks | Speed | FPS | Rate | Callback median / p95 (ms) | Late blocks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Doom | 830 | 100.0% | 60.01 | 1.000 | 15.3 / 16.0 | 0 |
| Virtua Fighter | 960 | 69.0% | 39.33 | 0.691 | 25.2 / 28.0 | 0 |
| Virtua Racing Deluxe | 1,500 | 74.4% | 42.70 | 0.739 | 22.9 / 27.9 | 0 |

All three runs completed pause, resume, reset and eject checks without a page error. There were no scheduling overlaps or queue restarts during measurement. [Adaptive playback](../src/browser.ts) lowered the pitch in the two slower games. These single runs measure browser submissions. They do not measure speaker output or establish sustained speed over a full game.

### Repeat in the development workspace

The development tools, games, snapshots and raw reports stay local. The public source includes the standalone builder. Use the frame ranges, input sequence, snapshot hashes and measurement procedure above to reproduce the comparison in another harness.

1. Run `npm ci`, `npm run typecheck` and `npm test`. Use the same Node version, source of cartridge dumps and clock settings. The local probes take `ROM_DIR` (default `32x-roms`). Missing or ambiguous matches fail the reference run.
2. Run `node scripts/mars-reference.mjs capture` once. This compiles the pinned release in a temporary directory. The v1.1.0 reference lives in `$XDG_CACHE_HOME/ts-32x/v1.1.0`, defaulting to `~/.cache/ts-32x/v1.1.0`. The older milestone comparisons select the original `milestone-6` cache and v1.0.0 tag. Set `MARS_BASELINE=v1.0.0` to select them explicitly. Use a fresh private `MARS_CACHE` to reproduce it without overwriting an earlier reference.
3. Run `node scripts/mars-reference.mjs quick` for the ten restored windows. Run `node scripts/mars-reference.mjs check` for a full comparison from startup, including the three long replays and the ten restore checks. The first differing frame and category identify where to investigate.
4. With Playwright 1.62.1 available to Node and the Chrome executable selected by `CHROME` if needed, run `node scripts/mars-benchmark.mjs` on an idle host. It builds from source, validates the browser output, times the two controls and adds C when the working bundle differs. Each run writes a timestamped JSON report with the engine versions, bundle hashes, individual frame times and summaries to the private cache. Set `PASSES` to increase the number of launches.
5. Rebuild the standalone file with `npm run build` before running the live checks. Keep profiling separate from wall-clock measurements.

```sh
node scripts/mars-audio.mjs dist/ts-32X.html "Virtua Fighter" 960 240
node scripts/mars-audio.mjs dist/ts-32X.html "Virtua Racing Deluxe" 1500 240
node scripts/mars-audio.mjs dist/ts-32X.html Doom 830 240
```

### Criteria for Milestone 6.1

In a 12-frame survey starting at each Virtua timing window, a single three-instruction register countdown (`NOP`, `DT`, `BF`) accounted for 18.3% of combined SH-2 steps in Virtua Fighter and 24.3% in Virtua Racing Deluxe. These counts identify work to investigate. They do not predict elapsed time saved.

For 6.1, change one thing at a time. Require the full replay, save and browser checks to pass. Look for repeatable improvements in both median and p95 beyond the spread of contemporary A/B controls, and check Doom and standalone audio for regressions. Keep the interpreter when results overlap or event order changes. The earlier fixed-size scheduling experiment diverged on frame 22 even with matching video.

## Milestone 6.1 SH-2 countdown loops

19 December 2026 · [Comparison protocol](#milestone-60-performance-baseline) · [Release core](https://github.com/ZeroGlitchX/ts-32X/tree/v1.0.0/src)

**Decision at 6.1 · Keep the release interpreter as the default.** The prototype improved typical frame times in both Virtua games. Only Virtua Racing Deluxe also improved its 95th percentile consistently. Doom ran slightly slower in the combined comparison. The [adoption criteria](#criteria-for-milestone-61) require both Virtua titles to improve beyond the variation between identical controls.

### What qualifies

The candidate recognizes `DT Rn / BF` and `NOP / DT Rn / BF` when the branch returns to the first instruction. At the beginning of a scheduling interval it inspects the processor's last fetched 16-byte cache line. All opcodes have to be present in that line. It checks the live tag and bytes, so the other SH-2 can change the underlying SDRAM without changing the instructions seen by this processor. It uses no cartridge ID, fixed program counter or new snapshot field.

In the release interpreter a taken iteration costs four or five clocks. The calculation handles a start at any instruction in the loop, an interruption between decrement and branch, and a taken branch whose last two clocks extend beyond the deadline. The final decrement and untaken branch run normally. The ordinary scheduler handles delay slots, sleep, blocked interrupts, active DMA, enabled internal interrupt sources, pending external requests and communication write observers.

During this interval the counting processor makes no shared bus accesses. The other SH-2 still runs one instruction or DMA grant at a time. Each step can move the PWM deadline. The countdown stops at the earliest of that live deadline, the current host or video boundary and the start of the final iteration. It accounts for each instruction fetch in cache replacement order, updates the register and T flag and preserves both instruction and clock totals.

### Work measured separately from timing

A counter run started from each of the three saved windows and replayed the same 120 frames. Counts include both processors. Each final state matched the release. The third column counts guest instructions represented by the calculation, which still consume their original emulated clocks.

| Game | SH-2 steps per frame | Instructions handled by shortcut per frame | Share |
| --- | ---: | ---: | ---: |
| Doom | 267,885 | 0 | 0% |
| Virtua Fighter | 522,865 | 93,109 | 17.8% |
| Virtua Racing Deluxe | 494,166 | 127,262 | 25.8% |

Restricting inspection to PCs in cached SDRAM avoided all loop decodes in the Doom window. A prototype that recorded a hint on backward branches performed worse in preliminary trials. The measured version checks the live cache and keeps ordinary instruction scheduling in a separate method.

### Offline Chrome timings

The runs used the [6.0 browser protocol](#browser-controls) on the same machine, with the same software versions and saved gameplay windows. A and B are identical copies of v1.0.0. C is the countdown prototype. The minified core hashes were `d26f290f5b00` for both controls and `d99d79063886` for C (SHA-256 prefixes). All times are milliseconds per frame. The last columns are the medians of the run statistics, using the lower middle value for an even number of runs.

**First comparison** · Five fresh launches in ABC, CBA, ABC, CBA, ABC order. Each game and build used a separate page with 120 warm-up frames and 120 measured frames.

| Game | Build | Run medians | Run p95s | Median | p95 |
| --- | :---: | ---: | ---: | ---: | ---: |
| Doom | A | 15.2, 15.0, 14.4, 15.9, 15.0 | 17.5, 15.6, 14.9, 17.9, 15.9 | 15.0 | 15.9 |
| Doom | B | 15.4, 14.5, 15.1, 15.7, 14.5 | 16.2, 15.2, 16.5, 16.2, 14.9 | 15.1 | 16.2 |
| Doom | C | 15.5, 14.7, 15.5, 14.8, 15.6 | 16.4, 15.8, 16.1, 16.1, 16.2 | 15.5 | 16.1 |
| Virtua Fighter | A | 23.4, 23.3, 22.8, 23.1, 22.7 | 24.7, 24.8, 24.6, 25.3, 25.4 | 23.1 | 24.8 |
| Virtua Fighter | B | 21.7, 22.6, 24.6, 24.0, 23.6 | 23.2, 23.5, 26.4, 25.5, 24.4 | 23.6 | 24.4 |
| Virtua Fighter | C | 22.5, 21.2, 22.7, 21.0, 21.6 | 25.4, 24.8, 23.4, 25.0, 24.0 | 21.6 | 24.8 |
| Virtua Racing Deluxe | A | 24.0, 24.0, 23.7, 23.4, 22.3 | 25.2, 24.8, 24.8, 25.0, 24.4 | 23.7 | 24.8 |
| Virtua Racing Deluxe | B | 22.7, 23.3, 22.8, 23.2, 22.4 | 24.9, 24.0, 24.3, 24.2, 24.7 | 22.8 | 24.3 |
| Virtua Racing Deluxe | C | 21.5, 22.5, 22.0, 22.9, 22.0 | 22.4, 23.8, 22.8, 24.1, 23.1 | 22.0 | 23.1 |

Virtua Racing Deluxe beat both controls in all five launches on both measures. Virtua Fighter improved its median, but its p95 overlapped the controls. Doom never entered a countdown and its summary median increased by 0.4–0.5 ms.

**Order check** · Six fresh launches repeated Doom and Virtua Fighter in ACB, BCA, CAB, BAC, ABC, CBA order, so every build ran twice in each position. The code, window and verification checks were unchanged.

| Game | Build | Run medians | Run p95s | Median | p95 |
| --- | :---: | ---: | ---: | ---: | ---: |
| Doom | A | 14.3, 14.5, 14.5, 14.8, 14.4, 14.4 | 14.8, 15.0, 14.9, 15.3, 15.1, 15.5 | 14.4 | 15.0 |
| Doom | B | 14.7, 14.3, 14.4, 14.5, 14.4, 14.2 | 17.3, 15.2, 14.7, 14.9, 14.8, 14.6 | 14.4 | 14.8 |
| Doom | C | 14.4, 14.5, 14.8, 14.7, 14.4, 15.0 | 14.9, 15.2, 15.3, 15.2, 15.0, 16.9 | 14.5 | 15.2 |
| Virtua Fighter | A | 22.2, 23.7, 22.7, 23.5, 21.7, 23.1 | 23.6, 25.6, 24.1, 24.3, 23.0, 25.0 | 22.7 | 24.1 |
| Virtua Fighter | B | 23.0, 23.7, 22.4, 22.5, 21.8, 23.9 | 24.3, 27.1, 23.3, 24.1, 23.1, 25.8 | 22.5 | 24.1 |
| Virtua Fighter | C | 19.7, 22.2, 20.0, 19.5, 22.6, 20.2 | 24.4, 25.0, 23.7, 23.1, 25.6, 24.2 | 20.0 | 24.2 |

Across all 11 launches of Virtua Fighter, C beat both controls on the median nine times and on p95 six times. The summary medians for A, B and C were 23.1, 23.0 and 21.2 ms. The corresponding p95s were 24.7, 24.3 and 24.4 ms. The 0.4 ms median p95 gain over the midpoint of each control pair was smaller than the 0.8 ms median absolute gap between those controls.

Doom’s combined medians were 14.5, 14.5 and 14.8 ms. Its p95s were 15.3, 15.2 and 15.8 ms. Although the standalone player kept up, the comparison gives no reason to add the check to every scheduling interval in a game with no eligible loops.

### Why the slow frames matter

The first comparison provides ten release samples and five candidate samples at each of 120 frame positions. For each position, subtract the median candidate time from the median release time. Rank the positions by their median release time. Grouping by the control avoids picking frames based on how much the optimization helped. The table gives the median count and median time saved within the first and last 12 positions in that ranking.

| Game | Release frames | Instructions handled by shortcut | Time saved (ms) |
| --- | --- | ---: | ---: |
| Virtua Fighter | Fastest 12 | 153,634 | 1.8 |
| Virtua Fighter | Slowest 12 | 33,080 | 0.3 |
| Virtua Racing Deluxe | Fastest 12 | 213,235 | 3.1 |
| Virtua Racing Deluxe | Slowest 12 | 78,313 | 1.4 |

The busiest Virtua Fighter frames give the shortcut much less work to remove. This grouping helps explain the timing distribution. The adoption decision uses the per-run median and p95 above.

### Standalone playback with countdowns

The [standalone protocol](#standalone-playback) measured 240 audio submissions per title using the same warm-up as 6.0. These are single samples with presentation and adaptive audio enabled. Use the repeated core comparison above to judge consistency.

| Game | 6.0 speed | Trial speed | Trial FPS | Median rate | Callback median / p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Doom | 100.0% | 100.0% | 59.51 | 1.000 | 15.9 / 17.4 |
| Virtua Fighter | 69.0% | 72.4% | 41.55 | 0.717 | 24.0 / 27.7 |
| Virtua Racing Deluxe | 74.4% | 81.9% | 47.35 | 0.832 | 20.6 / 26.9 |

No late submissions, overlaps, queue restarts or page errors occurred. Pause, resume, reset and eject passed. Adaptive playback still lowered pitch in both Virtua games. Their typical core frame times remained above the 16.7 ms NTSC budget.

### Correctness checks

- Both TypeScript checks and all 232 tests passed for C. Three new tests compared both processors with the original scheduler, including partial iterations, exits, wrapping counters, delay slots, invalidated cache lines, interrupts, DMA and changes to PWM timing from the other processor. A fourth checked a mid-loop restore. A separate seeded run matched 2,400 randomized cases.
- The full [release comparison](#reference-playback) matched all 3,982 frames, stereo blocks, processor timing, 349,802 ordered SH-2 events and final snapshots. Ten mid-frame saves matched on immediate re-save and 120 frames each. The version 2 format stayed unchanged.
- Chrome matched Node on all 360 sampled RGBA and PCM blocks. Both Chrome builds agreed on full state for each window, including the known cross-engine variation in Virtua Racing Deluxe. Every timed run matched the Chrome release state and sample count.
- The development workspace keeps the prototype and its four tests in `local/milestone-6.1/countdown.patch` and a separate offline player in `dist/app/ts-32X-countdown.html`. Applying the patch in a clean copy reproduced the tested HTML byte for byte. At the end of 6.1 the default source matched v1.0.0 and passed both TypeScript checks and all 228 release tests.

## Milestone 6.2 SH-2 interrupts and polling

**19 December 2026 · Adopt the combined build on the performance branch.** It beat both release controls on median time in every launch across all three games. Its improvement in the 95th percentile exceeded the control gap in both Virtua games. All four configurations retained the same save format.

### Interrupts and shared reads

An SH-2 can sample the same interrupt level and vector for thousands of instructions. The new implementation keeps those values in the processor. It recalculates them at the next instruction or DMA grant after a masked-in signal, a mask write, an acknowledgement, a change to that processor’s command bit, reset or restore. While any internal source is enabled, priority is resolved on every step. One final check after the last source is disabled replaces its level and vector, even when no interrupt remains.

The SH-2 still tests its status register and delay slot at each instruction boundary. The flag requesting a fresh calculation is derived locally and takes no snapshot space. A restore preserves the serialized interrupt level and vector until the next step. This matters when software saves immediately after an acknowledgement.

Virtua Racing Deluxe repeatedly reads communication bytes. Virtua Fighter polls the horizontal interrupt reload register with NOPs between the load and comparison. A shortcut in the shared byte-read decoder slowed Virtua Fighter in both preliminary launches. The selected version keeps every read in the original bus decoder. It recognizes a NOP after the normal fetch and charges its one clock directly. The fetch, cache age, bus waits, pending branch and instruction count all remain observable.

The counts below come from separate, instrumented runs of the [120-frame windows](#reference-playback) on both processors combined. Each release step assigned a level and vector. Only a small fraction changed either value. The number of level and vector changes matched exactly, as did the instruction totals, NOP fetches, communication reads, reload byte reads and final snapshots.

| Game | Release assignments | 6.2 assignments | Level or vector changes | Clears | NOP fetches |
| --- | ---: | ---: | ---: | ---: | ---: |
| Doom | 32,146,202 | 29,612 | 29,610 | 14,805 | 6,529,429 |
| Virtua Fighter | 62,743,757 | 44,358 | 44,296 | 22,148 | 8,748,599 |
| Virtua Racing Deluxe | 59,299,926 | 2 | 0 | 0 | 5,227,566 |

### Side-by-side comparison

The runs followed the [6.0 browser protocol](#browser-controls) in Chrome 159.0.8154.58 on the same Ryzen 7 260 host. **A and B** are identical v1.0.0 controls. **C** is the [6.1 countdown prototype](#milestone-61-sh-2-countdown-loops). **D** is 6.2 alone. **E** combines C and D. Their minified core SHA-256 prefixes are `d26f290f5b00` (A/B), `d99d79063886` (C), `5553f899956c` (D) and `197015b9551b` (E).

Each of five fresh launches ran each build in a separate page, rotating ADCBE one place left per launch so each build ran in each position once. Each page ran 120 warm-up frames, reloaded the same state and measured 120 frames. The 75 runs total 9,000 timed frames. Times are milliseconds per frame. The last two columns give the median of each series.

| Game | Build | Run medians | Run p95s | Median | p95 |
| --- | :---: | ---: | ---: | ---: | ---: |
| Doom | A | 14.3, 14.4, 14.4, 14.3, 14.7 | 14.6, 14.7, 14.9, 14.8, 15.2 | 14.4 | 14.8 |
| Doom | B | 14.3, 14.6, 14.5, 15.0, 14.3 | 14.8, 15.0, 15.8, 15.5, 14.7 | 14.5 | 15.0 |
| Doom | C | 14.3, 14.5, 15.4, 14.4, 14.4 | 14.8, 14.9, 16.1, 14.8, 14.9 | 14.4 | 14.9 |
| Doom | D | 14.1, 13.9, 14.0, 13.9, 14.0 | 14.5, 14.4, 14.5, 14.6, 14.5 | 14.0 | 14.5 |
| Doom | E | 13.9, 13.8, 13.7, 14.0, 13.7 | 14.4, 14.2, 14.4, 14.6, 14.1 | 13.8 | 14.4 |
| Virtua Fighter | A | 22.5, 21.2, 22.2, 21.9, 22.2 | 23.7, 22.9, 23.3, 23.1, 23.5 | 22.2 | 23.3 |
| Virtua Fighter | B | 22.2, 22.1, 22.5, 22.0, 21.6 | 23.2, 23.5, 23.6, 23.2, 23.0 | 22.1 | 23.2 |
| Virtua Fighter | C | 19.4, 20.7, 21.4, 19.0, 20.5 | 22.9, 24.8, 23.6, 22.4, 23.3 | 20.5 | 23.3 |
| Virtua Fighter | D | 20.0, 19.4, 20.1, 19.6, 20.5 | 22.0, 22.2, 22.7, 22.0, 22.2 | 20.0 | 22.2 |
| Virtua Fighter | E | 17.9, 19.3, 18.1, 18.9, 18.0 | 21.7, 22.2, 21.8, 23.1, 21.7 | 18.1 | 21.8 |
| Virtua Racing Deluxe | A | 22.6, 23.2, 22.2, 22.7, 22.0 | 23.5, 24.2, 23.5, 23.6, 22.7 | 22.6 | 23.5 |
| Virtua Racing Deluxe | B | 22.4, 22.9, 22.7, 22.0, 22.1 | 22.9, 23.7, 23.3, 23.1, 22.8 | 22.4 | 23.1 |
| Virtua Racing Deluxe | C | 21.4, 21.4, 21.5, 21.4, 21.3 | 22.2, 22.1, 22.6, 22.2, 22.1 | 21.4 | 22.2 |
| Virtua Racing Deluxe | D | 21.6, 21.6, 21.8, 21.5, 21.3 | 22.3, 22.2, 22.5, 22.7, 22.0 | 21.6 | 22.3 |
| Virtua Racing Deluxe | E | 20.2, 20.1, 20.1, 20.2, 20.1 | 21.0, 21.0, 21.0, 21.0, 20.9 | 20.1 | 21.0 |

**Consistency across launches.** For each launch, take the midpoint of the two control measurements and subtract the combined build’s value. The gain below is the median of those five differences. The control gap is the median absolute difference between A and B. A win requires beating both controls on that launch.

| Game | Comparison | Median gain | p95 gain | Wins on median | Wins on p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| Doom | Control gap | 0.20 | 0.50 | – | – |
| Doom | Combined | 0.70 | 0.65 | 5/5 | 5/5 |
| Virtua Fighter | Control gap | 0.30 | 0.50 | – | – |
| Virtua Fighter | Combined | 3.90 | 1.55 | 5/5 | 4/5 |
| Virtua Racing Deluxe | Control gap | 0.30 | 0.50 | – | – |
| Virtua Racing Deluxe | Combined | 2.30 | 2.35 | 5/5 | 5/5 |

The combined build beat each optimization alone on median time in both Virtua games in every launch. Compared with 6.2 alone, adding countdowns saved a median of 2.0 ms in Virtua Fighter and 1.4 ms in Virtua Racing Deluxe. On Virtua Fighter’s p95 the extra benefit over 6.2 alone was only 0.3 ms, smaller than the 0.5 ms gap between controls. The improvement over the release was clearer. Doom’s earlier slowdown disappeared even though its window contained no eligible countdowns.

Doom remained inside the 16.7 ms NTSC budget. The combined medians of 18.1 ms in Virtua Fighter and 20.1 ms in Virtua Racing Deluxe still exceed that budget before canvas and audio scheduling.

### Standalone games

Using the [same warm-up and 240 audio submissions](#standalone-playback), each build ran once per title with Canvas 2D and Web Audio active. Speed measures guest time per wall second. FPS counts canvas updates. Rate is the median Web Audio playback multiplier. The time columns cover callbacks including presentation and audio submission. These samples help assess playability. The repeated frame measurements above determine consistency.

| Game | Build | Speed | FPS | Rate | Median / p95 (ms) | Late / overlaps / restarts |
| --- | :---: | ---: | ---: | ---: | ---: | ---: |
| Doom | A | 100.0% | 60.01 | 1.000 | 15.2 / 16.6 | 0 / 0 / 0 |
| Doom | C | 100.0% | 59.51 | 1.000 | 15.3 / 16.4 | 0 / 0 / 0 |
| Doom | D | 100.0% | 60.01 | 1.000 | 15.0 / 15.6 | 0 / 0 / 0 |
| Doom | E | 99.6% | 59.01 | 1.000 | 15.1 / 16.7 | 0 / 0 / 0 |
| Virtua Fighter | A | 69.3% | 39.32 | 0.699 | 24.9 / 27.8 | 0 / 0 / 0 |
| Virtua Fighter | C | 77.1% | 44.55 | 0.771 | 22.0 / 26.0 | 0 / 0 / 0 |
| Virtua Fighter | D | 75.4% | 43.61 | 0.757 | 22.7 / 25.6 | 0 / 0 / 0 |
| Virtua Fighter | E | 81.3% | 47.50 | 0.818 | 20.8 / 24.6 | 0 / 0 / 0 |
| Virtua Racing Deluxe | A | 75.7% | 43.75 | 0.763 | 22.4 / 27.0 | 0 / 0 / 0 |
| Virtua Racing Deluxe | C | 83.1% | 48.53 | 0.843 | 20.2 / 25.3 | 0 / 0 / 0 |
| Virtua Racing Deluxe | D | 79.0% | 45.93 | 0.800 | 21.7 / 25.5 | 0 / 0 / 0 |
| Virtua Racing Deluxe | E | 84.1% | 48.96 | 0.847 | 20.2 / 25.3 | 0 / 0 / 0 |

The initial Doom run with E measured 99.6%. Repeating A then E reversed their earlier order. Both reached 100.0% speed with a median rate of 1.000, at 59.75 and 60.00 FPS respectively. No late blocks, overlaps or queue restarts occurred in the 14 runs. All passed pause, resume, reset and eject. Adaptive playback still lowered pitch in both Virtua games.

For the 6.2 comparison the players lived together in `dist/app/`. The release control was `ts-32X.html`, followed by `ts-32X-countdown.html` (C), `ts-32X-interrupts.html` (D) and `ts-32X-combined.html` (E). At the end of 6.2 the standard outputs `dist/ts-32X.html` and `dist/app/index.html` used E.

### Verification and reproduction

- Both builds passed both TypeScript checks. D passed 234 tests and E passed 238. Six new cases cover per-CPU commands and masks, priority and acknowledgement, an internal division interrupt, delay slots with a pending request, saves between command changes and sampling, and writes between shared reads.
- A separate seeded comparison of D with the release matched 150,000 steps, including 4,939 interrupt changes. It varied commands, masks, video and PWM requests, timer registers, watchdog state, division and communication writes.
- D and E each matched the release on all 3,982 gameplay frames, audio blocks, processor clocks and waits, 349,802 ordered interrupt and exception entries, and final snapshots. Ten mid-frame saves per build matched at restore, immediate re-save and for 120 subsequent frames. Save format version 2 is unchanged.
- All four builds matched the reference RGBA and PCM for all 360 browser frames. Each timed run matched its release sample count and complete Chrome state. The [known cross-engine difference](#browser-controls) in Virtua Racing Deluxe was unchanged.
- The development workspace keeps `local/milestone-6.1/countdown.patch`, `local/milestone-6.2/interrupts.patch` and `local/milestone-6.2/combined.patch`. Each applies independently to the release. After the [baseline setup](#repeat-in-the-development-workspace), run `node scripts/mars-benchmark.mjs --milestone-62` to rebuild the five entries in temporary directories. Add `--preflight` to verify output without timing. The diagnostic tools, patches, measurements and game data stay local.

## Milestone 6.3 SH-2 cartridge fetches

**19 December 2026 · Keep the 6.2 build as the default.** Doom used 4.7% less core time per frame at the median and already ran at full speed. Virtua Racing Deluxe showed no clear change. Virtua Fighter ran slightly slower in both standalone comparisons. The prototype and four regression tests remain available locally.

### Why this path

In the 6.2 Chrome profile, the general SH-2 read handler accounted for 13.6% of samples in Doom, 8.6% in Virtua Fighter and 5.1% in Virtua Racing Deluxe. Inlining affects sample attribution. Separate counters over the same 120-frame gameplay windows showed where the two SH-2s fetched instructions. These counts cover actual calls to `fetch16`. The [countdown shortcut](#what-qualifies) accounts for some additional instructions without issuing individual fetches.

| Game | Uncached lower ROM | SDRAM addresses | Private cache RAM |
| --- | ---: | ---: | ---: |
| Doom | 32,131,397 | 0 | 0 |
| Virtua Fighter | 0 | 34,104,600 | 17,443,984 |
| Virtua Racing Deluxe | 0 | 20,870,636 | 23,106,621 |

The candidate reads an aligned 16-bit opcode directly from the cartridge only at `$02000000–$021FFFFE`, with the cache off and both bytes present. It records the first fetch outside the boot ROM and reserves the shared bus on every transfer. Cache-enabled fetches, cache-through aliases, short images and the upper region with cartridge saves continue through the existing decoder. Data reads and instruction execution are unchanged.

Trials with earlier branch decoding, fewer register reads, additional cache probes and a shared SDRAM reader produced mixed results in the Virtua games.

An initial ROM prototype (`a5fc092aead0`) cut Doom's median time from 13.95 to 13.00 ms over six launches. Virtua Fighter's p95 rose from 22.00 to 22.45 ms, losing to both controls in four launches. Its paired slowdown of 0.50 ms exceeded the 0.25 ms control gap. The final candidate returns from the SDRAM path on both a same-line hit and a miss. Only other addresses reach the separate cartridge check. The goal was to improve Doom’s median and p95 beyond the gap between identical 6.2 controls while preserving standalone playback in both Virtua games.

### Comparison with 6.2

The [6.0 browser protocol](#browser-controls) ran on the same Ryzen 7 260 host with Chrome 159.0.8154.58 and V8 15.9.128.52. A and B are identical copies of the combined 6.2 core (`197015b9551b`). C adds the isolated ROM path (`d4319d142d37`). The identifiers are SHA-256 prefixes of the minified cores.

Six fresh launches covered all build orders (ACB, BCA, CAB, BAC, ABC, CBA). Every page warmed up for 120 frames and reloaded the same release state before measuring 120 frames, for 6,480 timed frames in total. All times are milliseconds per frame. Run statistics use nearest rank. The last two columns take the midpoint of the two middle results across launches.

| Game | Build | Run medians | Run p95s | Median | p95 |
| --- | :---: | ---: | ---: | ---: | ---: |
| Doom | A | 13.7, 13.9, 14.1, 13.9, 13.9, 14.1 | 14.1, 14.4, 14.5, 14.8, 15.5, 14.6 | 13.90 | 14.55 |
| Doom | B | 13.8, 14.2, 13.9, 14.0, 14.4, 13.8 | 14.3, 14.7, 14.3, 14.4, 15.0, 14.2 | 13.95 | 14.35 |
| Doom | C | 13.3, 13.9, 13.2, 13.7, 12.9, 13.1 | 13.8, 14.6, 13.7, 14.2, 14.1, 13.7 | 13.25 | 13.95 |
| Virtua Fighter | A | 18.8, 18.5, 18.6, 20.9, 18.5, 19.4 | 22.1, 22.0, 22.9, 23.0, 22.3, 22.4 | 18.70 | 22.35 |
| Virtua Fighter | B | 18.1, 18.9, 20.2, 20.5, 20.7, 18.9 | 21.9, 22.2, 24.1, 23.4, 22.5, 22.4 | 19.55 | 22.45 |
| Virtua Fighter | C | 19.5, 18.0, 18.1, 18.5, 18.4, 20.2 | 23.6, 21.9, 22.0, 23.0, 22.0, 22.3 | 18.45 | 22.15 |
| Virtua Racing Deluxe | A | 20.3, 20.2, 20.4, 20.1, 20.5, 20.7 | 21.2, 21.1, 21.2, 20.9, 21.5, 22.0 | 20.35 | 21.20 |
| Virtua Racing Deluxe | B | 20.2, 20.1, 20.2, 20.2, 20.2, 20.5 | 21.0, 20.8, 21.0, 21.2, 21.0, 21.5 | 20.20 | 21.00 |
| Virtua Racing Deluxe | C | 20.1, 20.1, 21.2, 20.1, 20.5, 20.9 | 20.9, 20.9, 22.5, 20.9, 21.6, 22.0 | 20.30 | 21.25 |

For each launch the gain is the midpoint of A and B minus C. The control gap is the absolute difference between A and B. The table gives the median of each set of six differences. A win beats both controls and a loss trails both. The other runs tied a control or fell between them.

| Game | Metric | 6.2 control gap | Gain over 6.2 | Wins | Losses |
| --- | --- | ---: | ---: | ---: | ---: |
| Doom | median | 0.250 | 0.625 | 5/6 | 0/6 |
| Doom | p95 | 0.350 | 0.550 | 5/6 | 0/6 |
| Virtua Fighter | median | 0.600 | 0.950 | 4/6 | 2/6 |
| Virtua Fighter | p95 | 0.200 | 0.200 | 4/6 | 1/6 |
| Virtua Racing Deluxe | median | 0.150 | -0.050 | 1/6 | 2/6 |
| Virtua Racing Deluxe | p95 | 0.300 | -0.100 | 1/6 | 2/6 |

Across the 12 control runs and six candidate runs, Doom’s median fell from 13.90 to 13.25 ms and p95 from 14.45 to 13.95 ms. It beat both controls on both metrics in five of six launches. Virtua Fighter’s median fell from 18.90 to 18.45 ms, with wide variation between controls. Its p95 gain matched the control gap. The changes in Virtua Racing Deluxe were smaller than the control gap. Both Virtua games still exceeded the 16.7 ms NTSC budget before canvas presentation and audio scheduling.

### Standalone comparison

Each offline player ran once per title with Canvas 2D and Web Audio enabled. The [playback protocol](#standalone-playback) measures 240 audio submissions after warm-up. Speed is emulated time per wall second. FPS counts canvas updates and rate is the median audio playback multiplier.

| Game | Build | Speed | FPS | Rate | Median / p95 (ms) | Late / overlaps / restarts |
| --- | :---: | ---: | ---: | ---: | ---: | ---: |
| Doom | 6.2 | 100.1% | 59.79 | 1.000 | 15.1 / 16.4 | 0 / 0 / 0 |
| Doom | 6.3 | 100.0% | 59.75 | 1.000 | 14.3 / 15.1 | 0 / 0 / 0 |
| Virtua Fighter | 6.2 | 82.3% | 48.17 | 0.835 | 20.6 / 23.6 | 0 / 0 / 0 |
| Virtua Fighter | 6.3 | 79.8% | 46.49 | 0.803 | 21.3 / 24.7 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.2 | 87.1% | 51.16 | 0.879 | 19.3 / 24.5 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.3 | 83.9% | 49.21 | 0.840 | 20.1 / 25.3 | 0 / 0 / 0 |

Doom held full speed in both players. The first runs favored 6.2 in both Virtua games. Reversing the order of the two players for each Virtua title gave the following results.

| Game | Build | Speed | FPS | Rate | Median / p95 (ms) | Late / overlaps / restarts |
| --- | :---: | ---: | ---: | ---: | ---: | ---: |
| Virtua Fighter | 6.2 | 79.7% | 46.45 | 0.803 | 21.3 / 24.7 | 0 / 0 / 0 |
| Virtua Fighter | 6.3 | 78.7% | 45.38 | 0.798 | 21.7 / 24.8 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.2 | 85.8% | 49.91 | 0.865 | 19.6 / 24.8 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.3 | 85.8% | 50.52 | 0.860 | 19.5 / 24.7 | 0 / 0 / 0 |

Virtua Racing Deluxe tied on emulated speed in the second comparison. Virtua Fighter trailed 6.2 by 2.5 and 1.0 percentage points. Two runs per player are too few to establish a general slowdown. They give little reason to switch the default when Doom already runs at full speed. All ten runs passed pause, resume, reset and eject. No late blocks, overlaps or queue restarts occurred.

A future experiment could measure the shared [Mode 5 renderer](../src/mode5.ts). It accounted for roughly 5–7% of the 6.2 Chrome samples across the three scenes. Start with scanline measurements and retain the same output checks.

### Checks and reproduction

- The prototype passed both TypeScript checks and 242 tests. The unchanged default passed both checks and 238 tests. Its rebuilt HTML matched the saved 6.2 player byte for byte. Four new cases cover bus reservations with two processors, ROM bounds and the save overlay, cache control and aliases, and replacement order across SDRAM branches.
- A seeded comparison against 6.2 matched 200,000 operations across two cartridge sizes, including 137,498 opcode reads. It checked values, bus costs, entry addresses and cache replacement state.
- The release comparison matched 3,982 gameplay frames, stereo samples, processor timing and waits, 349,802 ordered interrupt and exception entries, and final states. All ten mid-frame states matched on immediate re-save and through 120 more frames each. The format remains version 2.
- Both browser cores reproduced all 360 video and audio blocks. Every timed run matched its expected audio sample count and final Chrome state. The [known difference between Chrome and Node](#browser-controls) in Virtua Racing Deluxe remained unchanged.
- After the [baseline setup](#repeat-in-the-development-workspace), run `node scripts/mars-benchmark.mjs --milestone-63` or add `--preflight` to check just the browser output. The tool rebuilds 6.2 from the release and `local/milestone-6.2/combined.patch`, then applies `local/milestone-6.3/fetch.patch` on top for C. The patch includes the four new tests. Applying it to a clean copy of 6.2 reproduced the experimental HTML byte for byte. The diagnostics and patches stay local.
- Compare `dist/app/ts-32X-combined.html` and `dist/app/ts-32X-fetch.html` in the development workspace. At the end of 6.3, `dist/app/index.html` and `dist/ts-32X.html` still ran the 6.2 build.

## Milestone 6.4 Mode 5 tile rows

**19 December 2026 · Adopt the tile-row renderer on the performance branch.** The new renderer drew the same pixels faster in all 33 paired groups. Doom’s median core time improved by 0.20 ms. Whole-game results in both Virtua titles stayed within normal variation.

### Work per scanline

In a fresh Chrome CPU profile of the combined 6.2 build, Mode 5 rendering accounted for 7.4% of samples in Doom, 4.5% in Virtua Fighter and 5.0% in Virtua Racing Deluxe. The renderer originally looked up both plane entries for every screen dot. Each entry describes an eight-pixel row, so most of those lookups were duplicates.

The new path reads the name table and four bytes of pattern data once per visible part of a tile. It stops at the next tile, the window edge or a change in vertical scrolling. Two 320-byte arrays hold the plane indices for the current line, including the priority of transparent colors. Sprite masking, coverage, lighting and the 32X overlay retain their existing order. The buffers are overwritten on each enabled scanline and add no save-state data.

Across the three 120-frame windows, the renderer reduced plane lookups from 51,609,600 to 6,453,888. Virtua Fighter needed 2,688 extra runs beyond the aligned count because some rows began partway through a tile. Comparing the two renderers **before** the 32X overlay also checked pixels that the add-on eventually covered. All 25,804,800 host pixels, coverage bits, sprite flags and field masks agreed.

### Renderer timing

For each release checkpoint, a separate Chrome test held VRAM, CRAM, VSRAM and registers fixed and drew 224 lines at 320 pixels per line. Each page warmed up for 80 frames and then timed nine groups of 30. The figures below are median milliseconds per frame for two runs. These isolate the cost of Mode 5 drawing with static inputs.

| Game | 6.2 | Tile rows | Tile rows and packed RGBA |
| --- | ---: | ---: | ---: |
| Doom | 1.020, 1.023 | 0.623, 0.620 | 0.543, 0.557 |
| Virtua Fighter | 0.920, 0.917 | 0.637, 0.647 | 0.547, 0.567 |
| Virtua Racing Deluxe | 0.900, 0.903 | 0.620, 0.630 | 0.533, 0.543 |

Packing each color into a single RGBA write saved another 0.07–0.09 ms here. Two exploratory builds with that extra change had outlying runs in Virtua Fighter. The comparison below keeps the existing color writes and measures just the tile-row implementation.

The second check timed actual scanline inputs from each game in offline Chrome. The two renderers shared the same live video memories and registers, used separate output arrays and alternated which went first on each line. Each measured call drew one line 16 times with the same starting sprite mask, then divided elapsed time by 16. Checks outside the clock compared both outputs with 6.2 before the add-on overlay. The first ten frames warmed up the code. The table reports mean drawing time per frame for the remaining eleven ten-frame groups.

| Game | 6.2 (ms) | 6.4 (ms) | Drawing time saved | Groups faster |
| --- | ---: | ---: | ---: | ---: |
| Doom | 0.9997 | 0.6211 | 37.9% | 11/11 |
| Virtua Fighter | 0.9432 | 0.6540 | 30.7% | 11/11 |
| Virtua Racing Deluxe | 0.9044 | 0.6096 | 32.6% | 11/11 |

Repeating a line keeps its memory hot. The figures measure Mode 5 alone and represent about 0.29–0.38 ms of work saved per frame in this test. The following runs measure the whole core with ordinary memory access patterns.

### Gameplay against 6.2

The [browser protocol](#browser-controls) used Chrome 159.0.8154.58, V8 15.9.128.52 and the same Ryzen 7 260 host. A and B are identical 6.2 controls (`197015b9551b`). C adds the new renderer (`254c76e3a11f`). These are the SHA-256 prefixes of the minified cores. Each of six fresh launches ran one order (ACB, BCA, CAB, BAC, ABC, CBA) for every game. Each page warmed up for 120 frames, reloaded the same state and timed 120 frames of core execution and stereo audio drain. Times are milliseconds per emulated frame. The final columns are the medians of the six run statistics.

| Game | Build | Run medians | Run p95s | Median | p95 |
| --- | :---: | ---: | ---: | ---: | ---: |
| Doom | A | 14.2, 14.0, 13.9, 13.8, 13.7, 13.8 | 14.8, 14.3, 14.3, 14.3, 14.0, 14.5 | 13.85 | 14.30 |
| Doom | B | 14.0, 13.9, 13.8, 13.8, 13.7, 14.1 | 14.5, 14.5, 14.3, 14.5, 14.3, 14.6 | 13.85 | 14.50 |
| Doom | C | 13.7, 13.6, 13.8, 13.6, 13.5, 13.7 | 14.4, 14.2, 14.4, 14.1, 13.9, 14.0 | 13.65 | 14.15 |
| Virtua Fighter | A | 19.3, 18.0, 18.2, 18.1, 18.6, 19.0 | 22.2, 21.8, 21.8, 21.6, 22.0, 22.6 | 18.40 | 21.90 |
| Virtua Fighter | B | 19.2, 18.5, 19.2, 19.8, 18.6, 18.5 | 22.3, 21.9, 22.9, 22.2, 22.0, 22.1 | 18.90 | 22.15 |
| Virtua Fighter | C | 18.4, 18.5, 19.3, 18.1, 17.9, 21.5 | 22.2, 22.2, 21.6, 21.7, 21.7, 22.7 | 18.45 | 21.95 |
| Virtua Racing Deluxe | A | 20.6, 20.7, 20.2, 20.4, 20.3, 20.1 | 21.6, 21.5, 21.0, 21.9, 21.1, 21.0 | 20.35 | 21.30 |
| Virtua Racing Deluxe | B | 20.2, 20.4, 20.2, 20.3, 20.5, 20.3 | 21.0, 21.3, 21.1, 21.1, 21.4, 21.2 | 20.30 | 21.15 |
| Virtua Racing Deluxe | C | 20.5, 20.5, 19.9, 19.7, 20.2, 20.4 | 21.6, 21.5, 20.7, 20.6, 21.3, 21.2 | 20.30 | 21.25 |

For each launch the gain is the midpoint of A and B minus C. The control gap is the absolute difference between A and B. The table gives the median of each set of six differences. A win beats both controls and a loss trails both. Other runs tied a control or fell between them.

| Game | Metric | 6.2 control gap | Gain over 6.2 | Wins | Losses |
| --- | --- | ---: | ---: | ---: | ---: |
| Doom | median | 0.100 | 0.225 | 5/6 | 0/6 |
| Doom | p95 | 0.200 | 0.250 | 5/6 | 1/6 |
| Virtua Fighter | median | 0.500 | 0.225 | 2/6 | 2/6 |
| Virtua Fighter | p95 | 0.300 | 0.125 | 2/6 | 2/6 |
| Virtua Racing Deluxe | median | 0.200 | 0.125 | 3/6 | 1/6 |
| Virtua Racing Deluxe | p95 | 0.250 | -0.075 | 2/6 | 0/6 |

Pooling the 12 control runs and comparing their median with the six candidate runs, Doom went from 13.85 to 13.65 ms. The candidate beat both controls on median time and p95 in five of six launches. Virtua Fighter went from 18.60 to 18.45 ms and Virtua Racing Deluxe stayed at 20.30 ms. For both Virtua games, the paired changes in median time and p95 were smaller than the control gaps. Both still exceed the 16.7 ms NTSC budget.

### Standalone playback with the new renderer

Each [standalone check](#standalone-playback) measured 240 audio submissions with Canvas 2D and Web Audio active. Speed measures guest time per wall second, FPS counts canvas updates and rate is the median Web Audio multiplier. Doom and Virtua Racing Deluxe ran 6.2 first. Virtua Fighter ran 6.4 first.

| Game | Build | Speed | FPS | Rate | Median / p95 (ms) | Late / overlaps / restarts |
| --- | :---: | ---: | ---: | ---: | ---: | ---: |
| Doom | 6.2 | 99.3% | 58.77 | 1.000 | 15.0 / 16.9 | 0 / 0 / 0 |
| Doom | 6.4 | 100.0% | 59.76 | 1.000 | 14.9 / 15.9 | 0 / 0 / 0 |
| Virtua Fighter | 6.2 | 82.4% | 47.82 | 0.833 | 20.7 / 23.8 | 0 / 0 / 0 |
| Virtua Fighter | 6.4 | 81.1% | 47.35 | 0.821 | 20.8 / 25.0 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.2 | 87.3% | 51.49 | 0.873 | 19.1 / 24.7 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.4 | 86.4% | 50.94 | 0.871 | 19.3 / 25.0 | 0 / 0 / 0 |

The second comparison reversed the player order for each Virtua title.

| Game | Build | Speed | FPS | Rate | Median / p95 (ms) | Late / overlaps / restarts |
| --- | :---: | ---: | ---: | ---: | ---: | ---: |
| Virtua Fighter | 6.2 | 80.1% | 46.74 | 0.805 | 21.3 / 24.8 | 0 / 0 / 0 |
| Virtua Fighter | 6.4 | 81.0% | 47.28 | 0.804 | 21.0 / 24.3 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.2 | 85.1% | 50.03 | 0.855 | 19.6 / 25.0 | 0 / 0 / 0 |
| Virtua Racing Deluxe | 6.4 | 88.7% | 52.49 | 0.889 | 18.8 / 23.9 | 0 / 0 / 0 |

The first comparison favored 6.2 in both Virtua games. The second favored 6.4 in both. Two checks per build cannot establish a sustained FPS improvement. The decision rests on the repeatable reduction in drawing work, the output checks and the absence of a consistent playback regression. All ten runs passed pause, resume, reset and eject. No late blocks, overlaps or queue restarts occurred. Adaptive playback still lowered pitch in the Virtua games.

### Verification and reproduction

- Both TypeScript checks and all 243 tests passed. Five new tests cover a flipped tile split by column scrolling, both window directions, wrapped tile maps, output offsets and interlacing, and all 512 colors under all three lighting levels.
- A seeded comparison with 6.2 matched 100,000 randomized scanlines (28,802,880 pixels), including coverage, field masks, collision and overflow flags and row padding.
- The [release replay](#milestone-60-performance-baseline) matched 3,982 gameplay frames, stereo samples, processor clocks and waits, 349,802 ordered interrupt and exception entries and final states. Ten mid-frame saves matched on immediate re-save and for 120 subsequent frames each. The save format remains version 2.
- Both Chrome cores matched the 360 reference video and audio blocks. All 54 timed runs matched the original Chrome state and stereo sample count for their respective windows, with the [known Chrome and Node difference](#browser-controls) unchanged.
- After [baseline setup](#repeat-in-the-development-workspace), run `node scripts/mars-benchmark.mjs --milestone-64` in the development workspace. Add `--preflight` to check browser output without timing. The tool rebuilds 6.2 using `local/milestone-6.2/combined.patch` and applies `local/milestone-6.4/mode5.patch` on top for C. The two local players are `dist/app/ts-32X-combined.html` and `dist/app/ts-32X-mode5.html`. The patch, tests and diagnostics stay local.
- The Milestone 6.4 player grew by 496 bytes to 249,986 bytes. The standard outputs `dist/ts-32X.html` and `dist/app/index.html` now include the subsequent [audio corrections](TECHNICAL.md#live-audio). The saved `dist/app/ts-32X-mode5.html` retains the original 6.4 sound for comparison.
