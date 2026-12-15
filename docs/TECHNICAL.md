# ts-32X technical notes

[README](../README.md) · [Milestones](PLAN.md)

## What runs today

The baseline comes from [ts-GEN at 2b64fee](https://github.com/ZeroGlitchX/ts-GEN/tree/2b64feeb1752153ba51002d123eac0e107260354). The [machine](../src/machine.ts) and [external memory interface](../src/memory.ts) adapt the corresponding parts of ts-SCD. A device attaches before the 68000 reads the reset vectors. The current choices are an ordinary [Genesis cartridge](../src/cartridgeMemory.ts) and a [32X adapter](../src/mars/adapter.ts) with a cartridge inserted. Both use the Genesis cartridge boot path. The CD expansion port remains vacant.

| Area | Current behavior | Still to implement |
| --- | --- | --- |
| Startup | [Header decoding](../src/mars/header.ts) and [startup probe](../src/mars/startup.ts) check both replies and cartridge entry points. | Later boot and gameplay checkpoints. |
| Bus | [Main bus](../src/bus.ts), [Z80 bank window](../src/soundBus.ts) and Genesis VDP DMA share one external device. The SH-2s share ROM, SDRAM, video memory and the communication ports. | Refined arbitration, PWM requests and memory timing. |
| Video | [Genesis VDP](../src/vdp.ts) and [32X scanline compositor](../src/mars/scanline.ts) run together with timed page fills, buffer swaps and blanking interrupts. | Hardware checks of latch timing and bus stalls. |
| Audio | [FM and PSG mixer](../src/mixer.ts) for Genesis. The adapter accepts PWM initialization writes. | PWM playback and FIFO timing. |
| Browser | [Controls](../src/main.ts) run, pause, reset and eject both cartridge types. | Gameplay checks and versioned snapshots for the combined machine. |

## 32X startup checkpoint

The [cartridge parser](../src/cartridge.ts) normalizes raw and SMD data before examining the system field. `SEGA 32X` can have a territory suffix. The filename never selects the hardware. The user header starts at `$3C0`. Validate the source offset, SDRAM destination offset and length as aligned longwords. Check both program counters and vector bases against cartridge ROM or SDRAM, including cache-through aliases. [Sega’s boot sequence](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=79) prints `$3ED` as the end address. [The last vector base occupies four bytes](https://gendev.spritesmind.net/forum/viewtopic.php?t=65), so read through `$3EF` inclusive.

### 68000 view

[The memory maps](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=15) and [the adapter registers](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=21) define two phases. The 68000 reads the cartridge vectors at power-on. Software can move code to work RAM before setting ADEN and continuing in the shifted ROM window. The device sees the bus master, byte or word width, address and tick. Debugger peeks never advance the device or count as polls.

| Address | 68000 view |
| --- | --- |
| `$000000–$3FFFFF` | Initial ROM. With ADEN set, redirect the low 256 bytes to adapter vectors. RV restores ROM access above them for DMA. |
| `$840000–$87FFFF` | Drawing buffer and overwrite alias. FM controls host access. |
| `$880000–$8FFFFF` | First 512 KiB of ROM after enable. |
| `$900000–$9FFFFF` | One of four 1 MiB ROM banks selected by the low two bank bits. |
| `$A130EC–$A130EF` | Big-endian `MARS` identifier. |
| `$A130F0–$A130FF` | Cartridge bank control latches on odd byte lanes. |
| `$A15100–$A15111` | Enable, reset, video owner, interrupt requests, bank and DREQ setup. |
| `$A15112–$A15113` | 68000 write port for the DREQ0 FIFO. |
| `$A15120–$A1512F` | Eight communication words in a shared 16-byte store. |
| `$A15130–$A15139` | Initial PWM control, cycle and empty pulse ports. |
| `$A15180–$A1518B`, `$A15200–$A153FF` | Video registers and word-addressed palette. |

The adapter models exception redirects and a writable horizontal interrupt vector without bundling Sega firmware. Compare the [PicoDrive power-on state](https://github.com/notaz/picodrive/blob/master/pico/32x/32x.c#L223) and [vector handling](https://github.com/notaz/picodrive/blob/master/pico/32x/memory.c#L2249-L2256). ADEN stays set until a power cycle. With RV clear, reads of the disconnected low cartridge window above the vector table return ones. This approximates floating data. The built-in 68000 helper at `$C0` temporarily sets RV for a cartridge control write. The latches do not implement large-ROM bank remapping.

The 32X Acclaim cartridge marked `T-8104B` uses the existing [serial EEPROM model](../src/eeprom.ts) on the 68000 cartridge window. Its startup checks separate clock and data lines at `$200000` and `$200001`. This agrees with the [PicoDrive cartridge settings](https://github.com/notaz/picodrive/blob/master/pico/carthw.cfg). Serial data lasts for this load only.

### Transfers from the 68000

The 68000 programs the word count at `$A15110`, enables CPU writes with bit 2 of `$A15106` and writes data at `$A15112`. Each accepted word decrements the count. Zero as the initial count allows 65,536 words. The producer stops at completion, leaving buffered data for the SH-2. Clearing the enable explicitly discards pending data. See [Sega’s DREQ registers](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=23) and [PicoDrive’s FIFO handling](https://github.com/notaz/picodrive/blob/master/pico/32x/memory.c).

The adapter alternates between two four-word banks. A complete bank asserts DREQ0. The 68000 sees full at bit 7. SH-2 software reads full and empty at bits 15 and 14 of `$20004006`. Channel 0 reads words from the fixed port `$20004012` and writes to its programmed destination through the normal DMA path. The SH-2 transfer count and the 68000 producer count advance independently. Compare the [SH-2 register map](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=32) and the [jgenesis FIFO model](https://github.com/jsgroth/jgenesis/blob/master/backend/s32x-core/src/registers.rs).

### SH-2 side

[Two instances of the SH-2 interpreter](../src/mars/sh2.ts) share the [adapter bus](../src/mars/processors.ts). Each owns its registers, program counter, delayed branch, exception state and [on-chip devices](../src/mars/shDevices.ts). The SH-2 sees the communication words at `$20004020–$2000402F`. Both CPUs can read the cartridge at `$02000000` and use shared SDRAM at `$06000000`. Adding `$20000000` bypasses the cache. See [Sega’s SH-2 map](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=17) and the [SH7604 bus controller](https://antime.kapsi.fi/sega/files/sh7604.pdf#page=150).

Setting ADEN and releasing reset starts both processors with their own reset vectors. [Startup](../src/mars/boot.ts) has two paths.

- **Built-in** — The master executes an original SH-2 loop that reads the descriptor, copies longwords from the cartridge into SDRAM and relays the header checksum at `$20004028`. The cartridge parser separately checks that checksum. This path skips the full BIOS memory tests and checksum loop. The slave waits for the master to finish the upload. Each processor loads its vector base, writes its own [startup message](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=80) and jumps to the entry point from the cartridge header. [PicoDrive’s cartridge startup](https://github.com/notaz/picodrive/blob/master/pico/32x/32x.c#L170-L210) provides a comparison for the checksum handoff.
- **Local BIOS** — Supply a 256-byte 68000 vector table, a 2 KiB master image and a 1 KiB slave image with the cartridge. This replaces the generated vectors and both reset programs. The processors run the supplied instructions, including the firmware’s checksum calculation and upload. Size and reset-vector checks catch basic mix-ups. They do not authenticate a dump.

### Reproducing the checkpoint

The [probe](../src/mars/startup.ts) observes the master writing `M_OK` and the slave writing `S_OK`. It tracks which CPU wrote each byte and requires 68000 data reads of all eight matching bytes at `$A15120–$A15127`. It also checks that each processor fetched the entry named in the header. The probe never fills the communication registers. Timeout is 1.5 emulated seconds. The browser yields between slices so another selection or Eject can cancel a test. A failed test leaves the previous cartridge intact.

The browser proceeds from the checkpoint to live frames. The cartridge tooltip shows the boot method, final handshake read and entry addresses. Reset starts a fresh machine with the same files. The local diagnostic still stops at the handshake.

In the development workspace, build first and run the local checks. The optional second directory contains the user’s BIOS dumps, identified by `68000`, `Master` and `Slave` in their paths. The browser accepts the complete set by size, regardless of filename.

```sh
npm test
node scripts/mars-startup.mjs 32x-roms
node scripts/mars-startup.mjs 32x-roms bios
```

The generated test first checks both firmware messages. The 68000 then clears the ports and reads answers computed by uploaded SH-2 programs. The master adds 3 to the marker and the slave adds 7. Tests change the marker, check 16-bit wraparound and withhold a slave reply. A 68000 write of the expected token cannot substitute for a missing SH-2 write.

| Cartridge group | Built-in startup, master ticks | Local US BIOS, master ticks |
| --- | ---: | ---: |
| Generated diagnostic | 8,680 | Built-in only |
| Nine NTSC cartridges | 3,235,848–4,360,034 | 30,952,250–53,201,932 |
| One PAL cartridge | 3,239,166 | 30,576,322 |

All ten local cartridges reached both replies and both entry points on cold boot and reset with each startup method. The comparison covers the 68000 checkpoint, tick, communication writes, SH-2 registers, timing counters and SDRAM digest. The built-in run also hashes traced Genesis bus transfers. These measurements end before video or gameplay. Earlier, milestone 1 stopped after eight repeated reads at `$8807C2` from `$A15128` on all ten cartridges.

## 32X video

[Video memory](../src/mars/videoMemory.ts) holds two 128 KiB banks and a 256-entry palette. The CPU draws into the bank opposite the one on display. The FM bit selects which side can access the memories and registers. The 68000 sees the drawing bank at `$840000` and its overwrite alias at `$860000`. The SH-2 equivalents are `$24000000` and `$24020000`. The alias preserves each zero byte of a word write. A normal word write replaces both bytes. See [Sega’s memory maps](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=16) and [overwrite behavior](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=41).

Each scanline starts at the **word offset** in the corresponding entry of the display bank’s line table. Rows can repeat, scroll or point at unrelated locations. [The decoder](../src/mars/scanline.ts) wraps addresses within that bank and stops after 320 pixels. The [bitmap modes](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=49) share one BGR555 color layout, with red in the low five bits.

| Mode | Source |
| --- | --- |
| Blank | Keep the Genesis image, including its backdrop. |
| Packed pixel | Two palette indices per word, high byte first. SFT skips one dot for fine horizontal scrolling. |
| Direct color | One color word per pixel. Reuse rows when the picture would exceed one bank. |
| Run length | The low byte indexes the palette. The high byte plus one gives the run length. Clip the last run to the line. |

[Genesis Mode 5](../src/mode5.ts) outputs a coverage mask for the add-on alongside the final RGB pixels. A backdrop and an opaque tile can have identical RGB values. Only the opaque tile competes with 32X pixels. On an opaque Genesis dot, the 32X wins when the global PRI bit and the color’s high bit differ. Otherwise the Genesis dot wins. On a backdrop dot, any active 32X color wins, including palette entry zero. See [Sega’s priority diagram](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=48).

### Beam and interrupts

The [adapter scheduler](../src/mars/adapter.ts) advances the SH-2 pair to each horizontal blank and line latch before continuing. Genesis horizontal blank and the 32X interval use separate timing. Both use the same 3,420-master-tick scanline. The model uses 860 ticks of 32X horizontal blank, opens palette access after 24 ticks and samples the line at tick 668. Palette access is also allowed during vertical blank, blank mode and direct color. NTSC uses 224 active lines. PAL can use 224 or 240. The host VDP determines the output height and doubles the rows for interlace. H32 samples and their coverage expand to 320 dots. See [Sega’s timing figures](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=55).

- **Buffer selection** — FS reads back the current display bank. During active video the latest request takes effect at vertical blank. In blank mode or vertical blank it switches immediately.
- **Fill** — A data word triggers 1–256 word writes. Only the low address byte increments. A fill remains attached to its original bank across a swap. FEN reports a busy fill or refresh. The timing estimate uses three setup clocks plus one SH-2 clock per word, comparable to [PicoDrive’s fill event](https://github.com/notaz/picodrive/blob/master/pico/32x/memory.c#L745-L765). Overlapping triggers complete the earlier fill first.
- **Interrupts** — The shared H counter reloads after N + 1 lines. HEN allows counting through vertical blank. Each SH-2 enables and clears its own pending sources. Vertical blank uses level 12 and vector 70. Horizontal blank uses level 10 and vector 69. Both outrank command interrupts. See [interrupt controls](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=28) and [priority](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=70).

Timing is modeled at instruction and scanline boundaries. The precise phase between the VDPs, overlapping accesses, refresh stalls and changes during a line still need comparison with hardware.

### Video checks

![Sunset Gate with a cyan and pink tracer crossing a Genesis gate](sunset-gate.png)

**Sunset Gate** is an original test cartridge generated in the development workspace. Its 68000 program uploads the columns and crossbar to Genesis VRAM, loads both 32X banks and updates the line table before each swap. The cyan part crosses in front of the columns while the pink part goes behind them. The 16 different frames repeat with identical hashes in all three formats. The tests also compare pixels at the crossing to independent expected values.

```sh
node scripts/mars-pattern.mjs
node scripts/mars-video.mjs 32x-roms 300
```

Open any of the three generated `.32x` files in `dist/patterns/` with **Load ROM**. The second command checks local cartridges separately. All ten produced changing frames in the first 300 frames after the built-in handshake. The first nonuniform image arrived between frames 13 and 176. Samples included the PAL language selector in Darxide and the start prompt in Space Harrier. A logo, menu or animation is evidence of video output only. Input, sustained gameplay and audio sync require separate checks.

### Gameplay checks

The local probe runs three NTSC cartridges with the built-in startup. Run `npm run build` and `node scripts/mars-gameplay.mjs 32x-roms` in the development workspace. The first frame after both SH-2 replies is frame 0. Hold Start for five frames per press, beginning at frame 150.

| Cartridge | Input after startup | Original failure | Observed checkpoint |
| --- | --- | --- | --- |
| Doom (Japan, USA) | Start every 72 frames through 654. Hold Right from 900. | The room rendered as vertical bands while the HUD remained visible. | The first room shows walls, ceiling and floor. Turning changes the view through frame 969. |
| Virtua Fighter (Japan, USA) | Start every 75 frames through 675. | Missing fighters and arena geometry left the background exposed during the demo and first fight. | Akira and Jacky appear on the ring. Both the sky and floor retained detail throughout frames 980–1250. |
| Virtua Racing Deluxe (USA) | Start every 75 frames through 975. Hold B from 1390. | The 68000 stopped at `$8988EC` on the first FIFO word at `$A15112`. | The car accelerates on Big Forest. The SH-2 consumed 468,504 FIFO words through frame 1760. |

The probe checks for scene changes and counts adjacent rows with different pixel values in selected regions. In the original Doom capture the sample above the HUD had zero vertical changes. The updated run recorded at least 4,142 in every sampled frame. These checks catch a flat or missing layer. They cannot rule out timing artifacts in other scenes. Offline Chrome also reached all three checkpoints with keyboard input in the single-file build.

## Timing and performance

The [Genesis timing code](../src/videoTiming.ts) expresses active transfer slots relative to the horizontal interrupt and evenly spaces blanked slots as an approximation. The original [VDP timing notes](https://github.com/ZeroGlitchX/ts-GEN/blob/2b64feeb1752153ba51002d123eac0e107260354/docs/TECHNICAL.md#video) explain the rates and their sources. Keep this approximation visible when diagnosing scanline differences.

The current machine derives master ticks from the 68000 clock. One 68000 cycle takes seven master ticks and one Z80 cycle takes fifteen. [Region selection](../src/region.ts) supplies the master frequency and line count.

The [Renesas SH-1/SH-2/SH-DSP Software Manual](https://www.renesas.com/en/document/mas/sh-1sh-2sh-dsp-software-manual) is the reference for the integer instruction set, delay slots, status flags and exception handling. The interpreter counts core clocks separately from external waits. The scheduler runs each SH-2 at three clocks per seven Genesis master ticks. It derives deadlines from absolute time and carries instruction overshoot forward. The next ready CPU runs first, with the master winning ties. A held processor accrues no work.

A shared reservation charges one slot per 16-bit external transfer, including cache fills. Communication accesses are visible at instruction boundaries. This approximates contention between the two SH-2s. It leaves pipeline stalls, individual ROM and SDRAM wait states, and exact arbitration with the 68000 for later timing tests.

The [SH7604 hardware manual](https://antime.kapsi.fi/sega/files/sh7604.pdf) describes the implemented peripheral subset.

- Each CPU has a private 4 KiB write-through cache with 16-byte lines, two- and four-way modes, replacement controls and purge operations. A write through an uncached alias or the other CPU can leave an old line visible. The cache uses access order for replacement. Address-array programming is pending.
- The free-running counter supports the three internal prescalers, compares, overflow and interrupt priorities. External clock edges, input capture and watchdog behavior are pending.
- Each CPU has its own [signed division unit](https://antime.kapsi.fi/sega/files/sh7604.pdf#page=305). A write to `$FFFFFF04` starts 32-bit division. Writing the low 32 bits at `$FFFFFF14` after the high 32 bits at `$FFFFFF10` starts 64-bit division. BigInt preserves every dividend bit. Unrelated instructions can run during the 39 clocks, or six on overflow. Further division register access waits. The result aliases at `$FFFFFF18` and `$FFFFFF1C` agree with [jgenesis](https://github.com/jsgroth/jgenesis/blob/master/cpu/sh2-emu/src/divu.rs). Overflow sets the flag and can request an interrupt. The model saturates the quotient and clears the remainder in both cases. Partial results on interrupt-enabled overflow remain approximate.
- Each CPU has two auto-request DMA channels, completion interrupts and address alignment checks. Channel 0 also accepts [external requests from the 68000](#transfers-from-the-68000). Command interrupts have separate enables and acknowledgement. Horizontal and vertical video interrupts are connected. PWM requests remain pending.

### Milestone 0 measurements

The Genesis preview and the new console produced **121 identical frames**, including 52 different images. The bundled JavaScript was byte-identical. This establishes a reference for adding the SH-2 pair.

The development workspace includes an optional local probe. Run `npm run build` followed by `node scripts/baseline.mjs` with Playwright available to Node. Set `CHROME` to the Chrome executable if it differs from `/usr/bin/google-chrome`. Set `FRAME_LOG` to a file path to retain each frame digest. The probe uses a generated cartridge and needs no games or firmware.

**Replay.** The probe extends the 320 × 224 Signal Point fixture with a 68000 loop, a PSG tone and a vertical interrupt handler that scrolls the foreground according to the D-pad. Capture the initial frame, then supply 120 NTSC frame intervals of `3420 × 262 / 53693175` seconds. Hold Right on steps 11–60 and Left on 71–110, inclusive. Hash the RGBA bytes passed to the canvas for each frame. Hash the sequence of raw 32-byte digests in order.

| SHA-256 input | Digest |
| --- | --- |
| Generated cartridge | `07a2cef4de7379964a28631c628f0b0af774f78000a13cae66e9df4766fb4ce7` |
| Frame sequence | `178f45e9fe7899f84d000128442202a6e371071b43307613ab2c8d984feea2a1` |

**Real-time playback.** Measured separately in headless Chrome 159.0.8154.58 on Ubuntu 26.04.1 LTS, AMD Ryzen 7 260 with Radeon 780M, 1280 × 720 viewport, Pixel filter and 48 kHz Web Audio. Hold Right continuously, discard the first 120 audio blocks and time the next 600 updates. The table reports the median of three runs for each statistic.

| Preview | Median update | 95th percentile update | Median callback interval | Audio queue underruns |
| --- | ---: | ---: | ---: | ---: |
| Genesis baseline `c5cf740` | 4.0 ms | 4.6 ms | 16.7 ms | 0 / 1,800 |
| 32X console with Genesis core | 4.3 ms | 4.9 ms | 16.7 ms | 0 / 1,800 |

An update includes emulation, canvas submission and audio scheduling. Browser compositing and display latency are outside this timer. An underrun means the Web Audio clock passed the previous scheduled block’s end before the next block was submitted. The probe cannot measure dropouts at physical speakers. Timings varied between runs, so compare future builds on the same device with the same workload.

### Milestone 2 measurements

The milestone 2 preview reproduced all 121 milestone 0 frames and the same sequence digest. The Genesis playback check on the same Chrome version and CPU measured **3.9 ms median, 4.6 ms at the 95th percentile** with **0 underruns in 600 updates**. This single run is within the range of the earlier baseline.

Run `node scripts/mars-bench.mjs` with Playwright available to measure the pair separately. All three cases use the same generated cartridge after the 68000 receives both computed answers. The 68000 loops in place. The SH-2s either remain held in reset or increment registers in short branch loops. The probe warms up for 60 frames and times 240 calls to `runFrame()` with audio draining in offline Chrome.

| SH-2 configuration | Both CPUs’ instructions per frame | Median | 95th percentile |
| --- | ---: | ---: | ---: |
| Held in reset | 0 | 1.6 ms | 1.7 ms |
| Executing from SDRAM, cache off | 307,214 | 8.7 ms | 8.9 ms |
| Executing from SDRAM, cache on | 512,023 | 14.0 ms | 14.5 ms |

With the cache enabled, fewer simulated bus waits allow more instructions to run in each emulated frame. The second probe excludes canvas submission, Web Audio scheduling, 32X pixel composition and PWM. It measures CPU cost under a synthetic load. The margin against a 16.7 ms frame is small enough to recheck when adding video.

### Milestone 3 measurements

The milestone 3 preview matched the 121-frame Genesis reference again. The 600-update Genesis playback check measured 4.3 ms median, 5.1 ms at the 95th percentile and zero Web Audio queue underruns.

The same Chrome version and hardware ran `node scripts/mars-bench.mjs` with Sunset Gate. Each case discards 60 warm-up frames and measures the next 240 frames with both processors active, caches off and 307,214 combined SH-2 instructions per frame. Times include emulation, both video layers and draining the Genesis audio. They exclude canvas presentation and audio scheduling.

| Generated cartridge | Median | 95th percentile |
| --- | ---: | ---: |
| Processor loop, 32X layer blank | 9.1 ms | 9.6 ms |
| Sunset Gate, packed pixel | 10.0 ms | 10.2 ms |
| Sunset Gate, direct color | 10.3 ms | 10.5 ms |
| Sunset Gate, run length | 10.3 ms | 10.5 ms |

Games can execute more instructions, use different access patterns and exceed the host frame budget. The browser limits catch-up to 1.1 frame intervals per callback for 32X cartridges. A slow host can fall behind real time. Milestone 4 will measure sustained gameplay with PWM.

### Milestone 4 performance candidates

The local probe `node scripts/mars-profile.mjs 32x-roms` counts operations on both SH-2s for 120 frames per game. Build first. It follows the [gameplay input sequences](#gameplay-checks) using built-in startup. These Node.js 22.22.1 counts describe the workload. Measure elapsed time in an uninstrumented browser run.

| Game and frames | SH-2 steps per frame | DMA grants | DIVU eligible / total | DMUL per frame | MAC per frame | Same-line opcode hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Doom 850–969 | 277,167 | 0 | 7,207 / 10,067 (71.6%) | 98 | 0 | 0% |
| Virtua Fighter 980–1099 | 518,592 | 0 | 1,274 / 49,389 (2.6%) | 911 | 6,409 | 59.8% |
| Virtua Racing Deluxe 1500–1619 | 494,166 | 51,200 | 3,277 / 74,333 (4.4%) | 1,051 | 5,854 | 59.3% |

Steps include DMA grants. Grant and division counts cover the entire sample. Same-line hits count opcode cache hits in the same 16-byte line as that processor’s previous fetch, divided by all opcode fetches. Doom made no opcode cache lookups in this sample. Eight sequential 16-bit instructions fit a line, but real programs also branch, bypass the cache and execute from cache RAM.

Benchmark one change at a time against the same inputs. Compare median and 95th percentile frame times, audio underruns, frame and audio hashes, interrupt order and shared memory results. Repeat with PWM active.

1. **Peripheral checks.** [Each step](../src/mars/processors.ts) checks interrupts and DMA. The free-running timer and DIVU interrupt enables stayed clear in these samples. Benchmark a fast path for inactive sources. Recompute deadlines on register changes, device requests, reset and restore. Continue to deliver command, video and PWM interrupts, including when a CPU sleeps.
2. **Arithmetic.** Compare [DMUL and MAC](../src/mars/sh2.ts) using 16-bit partial products and explicit carries against the BigInt implementation. Cover signed and unsigned products, wrapping and saturation. A DIVU operation qualifies for the shortcut when the dividend is 32 bits or the high 32 bits sign-extend the low 32 bits. These can use truncating Number division with explicit zero and overflow handling. Keep exact wide arithmetic for the rest. Check remainder, flags and wait cycles.
3. **Instruction fetch.** Test a last-line shortcut in [the cache](../src/mars/shDevices.ts). Preserve replacement order, purge, eviction, cache mode changes and bypass behavior. Preserve big-endian byte order on hosts with little-endian typed arrays. Include self-modifying code and data accesses that evict instructions.
4. **Scheduling.** The pair chooses the next CPU after every instruction. A 16–32 cycle slice could reorder a shared SDRAM read, a DMA grant or a bus reservation before either CPU writes a control register. Compare traces with instruction-level scheduling and stop at shared accesses, interrupt deadlines and video events. Keep the current scheduler if equivalence or a speedup cannot be demonstrated.

## Shared resources and state

The browser uses `32x_` keys for preferences and battery data and `ts-32X` for IndexedDB slots. The [binary state codec](../src/state.ts) still identifies Genesis-only data with the `ts-GEN` format tag. Use a distinct versioned format for 32X snapshots and validate every component before replacing the running machine.

### Cartridge save checks

**Milestone 4** covers persistent in-game progress. The [32X adapter](../src/mars/adapter.ts) currently exposes no battery, and [browser startup](../src/main.ts) skips battery preparation after the 32X handshake. The [progress controls](../src/progress.ts) also use battery attachment to enable snapshots. Give snapshot support its own check for slots, quick keys and numbered shortcuts. Continue flushing the active battery on pause, reset, eject, cartridge changes and page hide. Restore cartridge bytes before the first guest save access and keep a failed or cancelled load from replacing active progress.

- **Serial EEPROM.** The local NBA Jam T.E. cartridge identifies as `T-8104B` and declares `RA` type `$E840`. Its [Acclaim board](../src/eeprom.ts) has 512 bytes. The first observed EEPROM access was in frame 5 after the built-in handshake. A bus test wrote and read two bytes in one session, but `saveBattery()` returned `undefined` and a fresh load read erased bytes. Expose committed bytes through the existing [battery API](../src/genesis.ts) and preserve per-cartridge storage keys.
- **Parallel SRAM.** A generated 32X image declaring `$F820` at `$200001–$2003FF` kept reading ROM after writing 1 to `$A130F1` to enable RAM. The equivalent Genesis image returned the written odd byte. Reuse the [board validation and lane rules](../src/boards.ts) with serial detection first. Pass the full cartridge descriptor to the adapter. Route control writes and decoded physical offsets through the board, including RV and [the banked cartridge window](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=16). Check write protection, ROM fallback, SH-2 visibility and invalid headers. [MAME lists SRAM for Chaotix](https://github.com/mamedev/mame/blob/master/hash/32x.xml). Its actual header, wiring and save behavior still need a local cartridge check.

**Milestone 5** covers whole-machine snapshots. Capture mapping latches and the EEPROM transaction in progress separately from committed battery data. Verify that loading an older slot preserves newer in-game progress, damaged or unrelated saves leave the running machine intact, and replay reproduces pending peripheral events.

## Checking results

Start with Sega’s manual and Renesas instruction tables. Check scanned diagrams when OCR is unclear. Use [ares](https://ares-emu.net/) and [PicoDrive](https://github.com/notaz/picodrive) for independent comparisons. Record the reference version, region, firmware, input sequence and first differing event. Leave disagreements open until a targeted test or hardware capture resolves them.
