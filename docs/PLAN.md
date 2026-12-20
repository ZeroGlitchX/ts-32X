# ts-32X milestones

[README](../README.md) · [Technical notes and references](TECHNICAL.md)

**[Version 1.1.0](https://github.com/ZeroGlitchX/ts-32X/releases/tag/v1.1.0) is the [performance baseline](POTENTIAL_OPTIMIZATIONS.md#v110-performance-baseline).** The single-file player includes the SH-2 and Mode 5 improvements through Milestone 6.4, along with corrected FM synthesis and pitch-preserving audio. Combined Sega CD and 32X titles are outside this release.

## 0. Console and performance baseline

- [x] Separate the repository, local media, browser storage and build output from ts-GEN.
- [x] Give the console a 32X identity and original standby image. Keep Gamepad setup, touch and keyboard feedback, persistent filters, volume, mute and eject.
- [x] Record the browser, hardware, frame times and audio underruns for a repeatable Genesis program. Check desktop and phone layouts.

**Verified** — The [console preview](console.png) and offline build passed layout checks at 14 viewport sizes with both pad types. Browser tests covered keyboard highlights, simulated multi-touch and USB controller input, remapping, persistent settings, save and load, pause, reset and eject. The [Genesis replay and performance measurements](TECHNICAL.md#milestone-0-measurements) matched all 121 reference frames and recorded no audio queue underruns.

## 1. Cartridge and adapter

- [x] Separate machine assembly and external memory using the ts-SCD interfaces.
- [x] Recognize 32X images, check their headers and ranges, and report missing or invalid boot data before replacing a running session.
- [x] Implement the 68000 view of the adapter, cartridge mapping, reset controls, communication registers and shared memory. Keep Genesis cartridges on their existing path.
- [x] Use a generated program to check the reset map, enable the adapter and reach the wait for the SH-2 pair.

**Verified** — The generated program and ten local cartridges reached [repeatable communication polls](TECHNICAL.md#reproducing-the-checkpoint). At that milestone the 68000 stopped at the first stable wait for the SH-2 pair.

## 2. SH-2 processors and startup

- [x] Build one SH-2 interpreter and test instruction results, delay slots, exceptions, interrupts and cycle accounting. Instantiate it twice with independent state.
- [x] Run both processors on the Genesis timeline. Model shared access, caches, timers and DMA as the startup and timing tests require.
- [x] Have each processor write a different response to the 68000. Compare execution cost against milestone 0 before adding graphics.

**Verified** — All ten local cartridges passed [both startup paths](TECHNICAL.md#reproducing-the-checkpoint) on cold boot and reset. Each SH-2 ran its own instructions, wrote its reply and fetched the cartridge entry point. A generated program also returned different answers to changing 68000 inputs. The [timing comparison](TECHNICAL.md#milestone-2-measurements) covers the Genesis replay and the cost of running both SH-2s before video.

## 3. Video

- [x] Implement line tables, palette and direct color, packed pixels, run-length decoding, fill and buffer selection.
- [x] Compose the Genesis and 32X layers using their priority and transparency rules. Check blanking, interrupts and buffer swaps.

**Verified** — [Sunset Gate](TECHNICAL.md#video-checks) produces identical frame hashes for a 16-frame loop encoded in all three modes. A two-color 32X tracer passes both in front of and behind Genesis tiles. Ten local cartridges produced changing output within 300 frames. Milestone 4 adds interactive gameplay and sound checks.

## 4. Audio and gameplay

- [x] Implement signed SH-2 division and 68000-to-SH-2 FIFO transfers. Repeat the [Doom, Virtua Fighter and Virtua Racing Deluxe checks](TECHNICAL.md#gameplay-checks).
- [x] Connect [32X cartridge saves](TECHNICAL.md#cartridge-save-checks) to browser storage. Verify NBA Jam T.E. EEPROM across reset, eject and reload. Defer snapshots until Milestone 5.
- [x] Map validated parallel SRAM through the adapter. Test the odd byte lane, write protection, overlapping ROM and both 68000 cartridge windows.
- [x] Add stereo PWM, FIFO timing, interrupts and DMA requests to the existing mixer.
- [x] Exercise gameplay, input, pause, reset and cartridge changes with local titles. Record the region, observed checkpoint and first fault for each run.
- [x] Count SH-2 arithmetic, opcode fetches and DMA activity in [three gameplay samples](TECHNICAL.md#milestone-4-measurements).
- [x] Benchmark idle peripheral checks, exact multiply and divide paths, and cached instruction fetches separately. Compare frame times, audio underruns and deterministic output against the existing core.
- [x] Test whether batching SH-2 instructions reduces scheduling overhead without changing shared bus timing. Keep instruction interleaving as the reference for any 16–32 cycle experiment.

**Verified** — Three interactive replays matched the PWM reference across 3,982 frames. [Browser checks](TECHNICAL.md#cartridge-save-checks) covered an EEPROM marker and a generated SRAM cartridge in the preview and standalone build. [Timing tests](TECHNICAL.md#milestone-4-measurements) put Doom under the NTSC frame budget on the test machine. Both Virtua games exceeded it. The emulator retains instruction-level interleaving because batching changed interrupt timing.

## 5. Preservation and release

- [x] Extend versioned snapshots to both SH-2s, shared memory, adapter, video, PWM and pending events. Test replay and rejection of incompatible saves.
- [x] Restore mapper and EEPROM protocol state while protecting newer battery data. Test interrupted writes, damaged saves and switching between cartridges in both browser builds.
- [x] Verify an in-game save through the NBA Jam T.E. menus.
- [x] Repeat gameplay and timing checks with PWM, save and reload. Check that scheduler and cache optimizations preserve interrupt order and replay results.
- [x] Check North American, Japanese and PAL timing and boot behavior. Document tested combinations and remaining gaps.
- [x] Verify the single-page app offline, check controller and save behavior after reload, and refresh the README screenshots.
- [x] Test automatic NTSC-J selection with a Japanese-only retail cartridge.
- [x] Check the portraits and in-ring characters in [WWF WrestleMania](TECHNICAL.md#gameplay-checks) and replay a match after a save.
- [x] Check the stage and HUD in Knuckles’ Chaotix during movement and after a browser reload.
- [x] Verify the [SRAM header, byte lane and saved progress](TECHNICAL.md#cartridge-save-checks) in Knuckles’ Chaotix after clearing Isolated Island.

**Verified** — [Ten 120-frame replays](TECHNICAL.md#32x-snapshots) matched after load. All 14 local games passed [startup, reset and restore](TECHNICAL.md#region-and-startup-checks) with both built-in startup and the US BIOS set. Sangokushi IV selected NTSC-J. [Knuckles’ Chaotix](TECHNICAL.md#gameplay-checks) showed both video layers in the preview and standalone builds. A clean build reproduced the [one-page app](TECHNICAL.md#offline-release-checks) without cartridges, firmware, test data or player saves.

## 6.0. Performance baseline

- [x] Compile the tagged release and the working sources separately. Keep the release checkpoints fixed across experiments.
- [x] Compare 3,982 frames starting at the SH-2 handshake. Check RGBA, stereo PCM, ordered exceptions and interrupts, processor clocks, PCs and final state.
- [x] Check ten mid-frame saves against the release. Verify immediate re-save and another 120 frames per cartridge.
- [x] Measure duplicate controls in offline Chrome. Record individual medians and p95s, then check the standalone player with Canvas 2D and Web Audio active.

**Verified** — The [Milestone 6.0 results](POTENTIAL_OPTIMIZATIONS.md#milestone-60-performance-baseline) document the original v1.0.0 comparison. The full suite passed 228 tests. Deliberate changes to expected video, audio, event and timing records each failed on the intended frame.

## 6.1. SH-2 countdown loops

- [x] Test a guarded implementation of register countdowns on both Virtua games. Keep the ordinary interpreter as the reference and use Doom as a control.
- [x] Preserve observable instruction ordering, cache replacement, bus reservations, interrupts and PWM deadlines. Retain the current save format.
- [x] Repeat the complete 6.0 comparison. Require reproducible gains beyond the variation between identical controls before adoption.

**Tested and deferred at 6.1.** The [countdown experiment](POTENTIAL_OPTIMIZATIONS.md#milestone-61-sh-2-countdown-loops) matched all replay and save checks. Both Virtua games improved their median frame times. Only Virtua Racing Deluxe consistently improved the slowest frames. Milestone 6.2 retested this change in combination with interrupt and polling work.

## 6.2. SH-2 interrupts and polling

- [x] Measure interrupt priority changes and repeated shared reads. Keep every read on its original instruction boundary.
- [x] Test command writes, masks, acknowledgements, internal sources, branch slots and restore between a write and the next instruction.
- [x] Compare 6.1 alone, 6.2 alone and both together with identical release controls. Repeat gameplay, save and standalone audio checks.

**Verified and included in v1.1.0.** The [combined build](POTENTIAL_OPTIMIZATIONS.md#milestone-62-sh-2-interrupts-and-polling) improved typical and slow frames in both Virtua games against the release and kept Doom within budget. All 238 tests passed. Both Virtua games still exceeded the NTSC budget on the test host.

## 6.3. SH-2 cartridge fetches

- [x] Profile the combined build and count opcode fetches by memory region.
- [x] Test direct reads below the save window while preserving bus reservations, entry tracking, cache behavior and open bus.
- [x] Compare with two identical 6.2 controls, replay ten cartridges and check standalone audio.

**Tested and deferred.** See the [cartridge fetch comparison](POTENTIAL_OPTIMIZATIONS.md#milestone-63-sh-2-cartridge-fetches). Doom used 4.7% less core time per frame at the median and already ran at full speed. Virtua Racing Deluxe showed no clear change. Virtua Fighter ran slightly slower in both standalone comparisons. The prototype and four regression tests remain available locally.

## 6.4. Mode 5 tile rows

- [x] Measure Genesis plane rendering and decode one visible tile row at a time.
- [x] Check scrolling, window boundaries, interlace, transparency and lighting. Compare host pixels and coverage before the 32X overlay.
- [x] Repeat release replays, six Chrome launches against duplicate 6.2 controls and standalone playback in both orders for the Virtua games.

**Included in v1.1.0.** The new renderer drew the same pixels faster in all 33 paired groups. Doom’s median core time improved by 0.20 ms. Whole-game results in both Virtua titles stayed within normal variation. See the [Mode 5 comparison](POTENTIAL_OPTIMIZATIONS.md#milestone-64-mode-5-tile-rows).

## v1.1.0 release baseline

- [x] Preserve pitch during slow 32X playback and correct FM modulation and feedback for both cartridge types.
- [x] Check 5,182 frames against v1.0.0 for video, timing, sample counts and ordered processor events. Verify all ten mid-frame saves and retain the existing save format.
- [x] Test the single-file player in offline Chrome with Doom, Virtua Fighter and Virtua Racing Deluxe. See [live audio measurements](TECHNICAL.md#live-audio).

### Future checks

- Use v1.1.0 as the control for future optimizations. Keep the v1.0.0 reference for historical comparisons.
- Trace occasional audio stutter during longer races and fights. Compare frame time, queue depth and audio transitions at the same instant.
- Verify Japanese and European BIOS sets when local dumps are available.
