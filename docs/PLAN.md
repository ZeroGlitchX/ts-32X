# ts-32X milestones

[README](../README.md) · [Technical notes and references](TECHNICAL.md)

**Starting point** — A working Genesis emulator in its own repository. The first target is a cartridge-based 32X on an NTSC Genesis. Defer combined Sega CD and 32X titles until the cartridge path works. Keep the emulator in TypeScript throughout.

## 0. Console and performance baseline

- [x] Separate the repository, local media, browser storage and build output from ts-GEN.
- [ ] Give the console a 32X identity and original standby image. Keep Gamepad setup, touch and keyboard feedback, persistent filters, volume, mute and eject.
- [ ] Record the browser, hardware, frame times and audio underruns for a repeatable Genesis program. Check desktop and phone layouts.

**Done when** the same input produces the same Genesis frames before and after the visual changes, with a performance baseline for the extra processors.

## 1. Cartridge and adapter

- [ ] Recognize 32X images, check their headers and ranges, and report missing or invalid boot data before replacing a running session.
- [ ] Implement the 68000 view of the adapter, cartridge mapping, reset controls, communication registers and shared memory. Keep Genesis cartridges on their existing path.
- [ ] Use a generated program to check the reset map, enable the adapter and reach the wait for the SH-2 pair.

**Done when** the 68000 reaches a documented startup checkpoint and reset repeats its bus trace.

## 2. SH-2 processors and startup

- [ ] Build one SH-2 interpreter and test instruction results, delay slots, exceptions, interrupts and cycle accounting. Instantiate it twice with independent state.
- [ ] Run both processors on the Genesis timeline. Model shared access, caches, timers and DMA as the startup and timing tests require.
- [ ] Have each processor write a different response to the 68000. Compare execution cost against milestone 0 before adding graphics.

**Done when** both replies arrive deterministically across cold boot and reset, without a hard-coded boot response.

## 3. Video

- [ ] Implement line tables, palette and direct color, packed pixels, run-length decoding, fill and buffer selection.
- [ ] Compose the Genesis and 32X layers using their priority and transparency rules. Check blanking, interrupts and buffer swaps.

**Done when** a test pattern exercises all three modes and a moving foreground crosses the Genesis layer with correct priority.

## 4. Audio and gameplay

- [ ] Add stereo PWM, FIFO timing, interrupts and DMA requests to the existing mixer.
- [ ] Exercise gameplay, input, pause, reset and cartridge changes with local titles. Record the region, observed checkpoint and first fault for each run.
- [ ] Profile the combined system against the baseline and investigate audio dropouts and slow frames.

**Done when** a repeatable input sequence reaches interactive gameplay with synchronized video and sound. Report performance on the measured devices.

## 5. Preservation and release

- [ ] Extend versioned snapshots to both SH-2s, shared memory, adapter, video, PWM and pending events. Test replay and rejection of incompatible saves.
- [ ] Check North American, Japanese and PAL timing and boot behavior. Document tested combinations and remaining gaps.
- [ ] Verify the single-page app offline, check controller and save behavior after reload, and add a current console screenshot to the README.

**Done when** the release candidate matches the tested preview and contains no cartridges, firmware or user data.
