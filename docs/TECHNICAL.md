# ts-32X technical notes

[README](../README.md) · [Milestones](PLAN.md)

## What runs today

This repository starts from [ts-GEN at 2b64fee](https://github.com/ZeroGlitchX/ts-GEN/tree/2b64feeb1752153ba51002d123eac0e107260354). It runs the Genesis side of the system. All 32X hardware below is planned.

| Area | Existing implementation | Planned extension |
| --- | --- | --- |
| Startup | [Cartridge parser](../src/cartridge.ts), [boards](../src/boards.ts) and [machine assembly](../src/genesis.ts) select a cartridge, region and reset path. | Inspect the 32X header and attach the adapter before reset. Keep the Genesis path available. |
| Bus and time | [Main bus](../src/bus.ts) and [arbiter](../src/arbiter.ts) coordinate the 68000, Z80 and video DMA. | Provide separate 68000 and SH-2 views of adapter registers and memory. Coordinate access on one timeline. |
| Video | [VDP](../src/vdp.ts) and [Mode 5 renderer](../src/mode5.ts) produce the Genesis image. | Retain the priority information needed for 32X composition before converting the final pixels for display. |
| Audio | [Sound bus](../src/soundBus.ts) and [mixer](../src/mixer.ts) advance FM and PSG audio. | Add timed PWM samples to the same stereo mix. |
| Browser | [UI](../src/main.ts), [browser host](../src/browser.ts) and [storage](../src/storage.ts) handle files, controls, output and saves. | Report the active hardware and boot stage. Keep browser APIs outside the CPU and bus code. |

The [Genesis timing code](../src/videoTiming.ts) expresses active transfer slots relative to the horizontal interrupt and evenly spaces blanked slots as an approximation. The original [VDP timing notes](https://github.com/ZeroGlitchX/ts-GEN/blob/2b64feeb1752153ba51002d123eac0e107260354/docs/TECHNICAL.md#video) explain the rates and their sources. Keep this approximation visible when diagnosing scanline differences.

## First 32X boot

1. Validate the user header starting at `$3C0`, including the source, destination, length, entry points and vector bases. Check alignment and bounds before copying data. Use [Sega’s 32X Hardware Manual, chapter 5](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=79) for the boot sequence. The manual prints `$3ED` as the end address. [The last vector base occupies four bytes](https://gendev.spritesmind.net/forum/viewtopic.php?t=65), so read through `$3EF` inclusive.
2. Trace the 68000 from reset through adapter enable and SH-2 startup. Distinguish a processor waiting for reset release from one polling a communication register.
3. Map the eight 16-bit communication registers to a single backing store. Trace which CPU writes each word and when another CPU first observes it. Check both startup replies against [Sega’s communication protocol](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=68).
4. Repeat with a generated program that exchanges new values after startup. A boot logo alone cannot establish that both processors executed their own code.

Keep any firmware files local. Record which boot path a test used so that a simulated startup cannot be mistaken for verified boot ROM execution.

## Timing and performance

The current machine derives master ticks from the 68000 clock. One 68000 cycle takes seven master ticks and one Z80 cycle takes fifteen. [Region selection](../src/region.ts) supplies the master frequency and line count.

Use two instances of one SH-2 interpreter. Each needs independent registers, delayed branch state, interrupts, cache and on-chip peripherals. Follow the SH-2 entries in the [Renesas SH-1/SH-2/SH-DSP Software Manual](https://www.renesas.com/en/document/mas/sh-1sh-2sh-dsp-software-manual) for instruction semantics and timing. Account for external bus waits separately.

Advance to the next observable event, carrying fractional clock remainders forward. Synchronize before a shared read, a change of bus ownership or an interrupt. Start with deterministic ordering on one thread. Record the tick, CPU, PC, operation, width, address and value at the first divergence. Compare frame hashes and audio output with tracing off before accepting an optimization.

Measure time per frame after warm-up, including the median and 95th percentile, and count audio underruns. Compare the Genesis baseline, both active SH-2s, then the full video and audio path on the same device.

## Shared resources and state

[Sega’s hardware overview](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=8) describes 256 KiB of SDRAM, two 128 KiB framebuffers, three pixel formats and stereo PWM. Keep display and drawing buffer selection separate. Test packed pixel, direct color and run-length lines individually before mixing them with Genesis graphics.

The browser uses `32x_` keys for preferences and battery data and `ts-32X` for IndexedDB slots. The [binary state codec](../src/state.ts) still identifies Genesis-only data with the `ts-GEN` format tag. Use a distinct versioned format for 32X snapshots and validate every component before replacing the running machine.

## Checking results

Start with Sega’s manual and Renesas instruction tables. Check scanned diagrams when OCR is unclear. Use [ares](https://ares-emu.net/) and [PicoDrive](https://github.com/notaz/picodrive) for independent comparisons. Record the reference version, region, firmware, input sequence and first differing event. Leave disagreements open until a targeted test or hardware capture resolves them.
