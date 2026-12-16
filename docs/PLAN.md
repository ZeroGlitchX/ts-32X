# ts-32X milestones

[README](../README.md) · [Technical notes and references](TECHNICAL.md)

**Milestones 0–5 complete.** [Version 1.0.0](https://github.com/ZeroGlitchX/ts-32X/releases/tag/v1.0.0) packages the TypeScript emulator as a single offline HTML file. Combined Sega CD and 32X titles are outside this release.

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

### Future checks

- Verify Japanese and European BIOS sets when local dumps are available.
- Revisit slower games, especially the two Virtua titles, when further profiling is useful. Keep the existing replay and timing checks as the baseline.
