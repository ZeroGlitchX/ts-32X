# ts-32X technical notes

[README](../README.md) · [Milestones](PLAN.md)

## What runs today

The baseline comes from [ts-GEN at 2b64fee](https://github.com/ZeroGlitchX/ts-GEN/tree/2b64feeb1752153ba51002d123eac0e107260354). The [machine](../src/machine.ts) and [external memory interface](../src/memory.ts) adapt the corresponding parts of ts-SCD. A device attaches before the 68000 reads the reset vectors. The current choices are an ordinary [Genesis cartridge](../src/cartridgeMemory.ts) and a [32X adapter](../src/mars/adapter.ts) with a cartridge inserted. Both use the Genesis cartridge boot path. The CD expansion port remains vacant.

| Area | Current behavior | Still to implement |
| --- | --- | --- |
| Startup | [Header decoding](../src/mars/header.ts) and [startup probe](../src/mars/startup.ts) check both replies and cartridge entry points. | Broader region and firmware coverage. |
| Bus | [Main bus](../src/bus.ts), [Z80 bank window](../src/soundBus.ts) and Genesis VDP DMA share one external device. The SH-2s share ROM, SDRAM, video memory and the communication ports. | Refined arbitration and memory timing. |
| Video | [Genesis VDP](../src/vdp.ts) and [32X scanline compositor](../src/mars/scanline.ts) run together with timed page fills, buffer swaps and blanking interrupts. | Hardware checks of latch timing and bus stalls. |
| Audio | [FM and PSG mixer](../src/mixer.ts) for Genesis. The [32X PWM unit](../src/mars/pwm.ts) adds stereo audio, timer interrupts and DMA requests. | Hardware comparison of output levels and filter response. |
| Browser | [Controls](../src/main.ts) run, pause, reset and eject both cartridge types. Numbered slots, quick states and supported SRAM and EEPROM saves work on both. | More cartridge and browser coverage. |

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
| `$A15130–$A15139` | PWM routing, cycle, left, right and mono pulse ports. |
| `$A15180–$A1518B`, `$A15200–$A153FF` | Video registers and word-addressed palette. |

The adapter models exception redirects and a writable horizontal interrupt vector without bundling Sega firmware. Compare the [PicoDrive power-on state](https://github.com/notaz/picodrive/blob/master/pico/32x/32x.c#L223) and [vector handling](https://github.com/notaz/picodrive/blob/master/pico/32x/memory.c#L2249-L2256). ADEN stays set until a power cycle. With RV clear, reads of the disconnected low cartridge window above the vector table return ones. This approximates floating data. The built-in 68000 helper at `$C0` temporarily sets RV for a cartridge control write. The latches do not implement large-ROM bank remapping.

The 32X Acclaim cartridge marked `T-8104B` uses the existing [serial EEPROM model](../src/eeprom.ts) on the 68000 cartridge window. Its startup checks separate clock and data lines at `$200000` and `$200001`. This agrees with the [PicoDrive cartridge settings](https://github.com/notaz/picodrive/blob/master/pico/carthw.cfg). The [battery image](#cartridge-save-checks) includes committed EEPROM bytes.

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
| Eleven US NTSC cartridges | 3,235,848–4,360,034 | 30,952,250–53,201,932 |
| One Japanese NTSC cartridge | 3,237,458 | 52,243,366 |
| Two PAL cartridges | 3,239,166–4,358,032 | 30,576,322–32,041,870 |

All 14 local cartridges reached both replies and both entry points on cold boot and reset with each startup method. The comparison covers the 68000 checkpoint, tick, communication writes, SH-2 registers, timing counters and SDRAM digest. The built-in run also hashes traced Genesis bus transfers. These measurements end before video or gameplay. Earlier, milestone 1 stopped after eight repeated reads at `$8807C2` from `$A15128` on the original ten cartridges.

## 32X video

[Video memory](../src/mars/videoMemory.ts) holds two 128 KiB banks and a 256-entry palette. The CPU draws into the bank opposite the one on display. The FM bit selects which side can access the memories and registers. The 68000 sees the drawing bank at `$840000` and its overwrite alias at `$860000`. The SH-2 equivalents are `$24000000` and `$24020000`. The alias preserves each zero byte of a word write. A normal word write replaces both bytes. See [Sega’s memory maps](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=16) and [overwrite behavior](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=41).

Each scanline starts at the **word offset** in the corresponding entry of the display bank’s line table. Rows can repeat, scroll or point at unrelated locations. [The decoder](../src/mars/scanline.ts) wraps addresses within that bank and stops after 320 pixels. The [bitmap modes](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=49) share one BGR555 color layout, with red in the low five bits.

| Mode | Source |
| --- | --- |
| Blank | Keep the Genesis image, including its backdrop. |
| Packed pixel | Two palette indices per word, high byte first. SFT skips one dot for fine horizontal scrolling. |
| Direct color | One color word per pixel. Reuse rows when the picture would exceed one bank. |
| Run length | The low byte indexes the palette. The high byte plus one gives the run length. Clip the last run to the line. |

[Genesis Mode 5](../src/mode5.ts) decodes each visible section of an eight-pixel tile row from a single big-endian 32-bit read. A mid-tile change in vertical scrolling starts a fresh lookup at the 16-pixel column boundary. Plane B fills one 320-byte line buffer. Plane A and the window share another. Both carry the priority bit even for transparent colors. The buffers are rebuilt on each enabled line, so VRAM changes and restored states need no cache invalidation. See the [Mode 5 measurements](POTENTIAL_OPTIMIZATIONS.md#milestone-64-mode-5-tile-rows).

The Genesis renderer outputs a coverage mask for the add-on alongside the final RGB pixels. A backdrop and an opaque tile can have identical RGB values. Only the opaque tile competes with 32X pixels. On an opaque Genesis dot, the 32X wins when the global PRI bit and the color’s high bit differ. Otherwise the Genesis dot wins. On a backdrop dot, any active 32X color wins, including palette entry zero. See [Sega’s priority diagram](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=48).

### Beam and interrupts

**Palette access.** The [68000 bus](../src/bus.ts) and [both SH-2s](../src/mars/processors.ts) wait for the [next palette access window](../src/mars/videoMemory.ts) when PEN is clear. The 68000 holds the bus and advances the other devices to the first eligible CPU clock. Each SH-2 accounts for the delay in its instruction cost, checking each word of a longword separately. Byte access remains unsupported and FM still controls ownership. This follows [Sega’s palette timing note](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=44). SH-2 timing still uses instruction boundaries, so simultaneous accesses near the closing edge are approximate.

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

Open any of the three generated `.32x` files in `dist/patterns/` with **Load ROM**. The second command checks local cartridges separately. The original ten cartridges produced changing frames in the first 300 frames after the built-in handshake. The first nonuniform image arrived between frames 13 and 176. Samples included the PAL language selector in Darxide and the start prompt in Space Harrier. A logo, menu or animation is evidence of video output only. Input, sustained gameplay and audio sync require separate checks.

### Gameplay checks

The local probe runs three NTSC cartridges with the built-in startup. Run `npm run build` and `node scripts/mars-gameplay.mjs 32x-roms` in the development workspace. The first frame after both SH-2 replies is frame 0. Hold Start for five frames per press, beginning at frame 150.

| Cartridge | Input after startup | Original failure | Observed checkpoint |
| --- | --- | --- | --- |
| Doom (Japan, USA) | Start every 72 frames through 654. Hold Right from 900. | The room rendered as vertical bands while the HUD remained visible. | The first room shows walls, ceiling and floor. Turning changes the view through frame 969. |
| Virtua Fighter (Japan, USA) | Start every 75 frames through 675. | Missing fighters and arena geometry left the background exposed during the demo and first fight. | Akira and Jacky appear on the ring. Both the sky and floor retained detail throughout frames 980–1250. |
| Virtua Racing Deluxe (USA) | Start every 75 frames through 975. Hold B from 1390. | The 68000 stopped at `$8988EC` on the first FIFO word at `$A15112`. | The car accelerates to 248 km/h on Big Forest by frame 1760. |

The probe checks for scene changes and counts adjacent rows with different pixel values in selected regions. In the original Doom capture the sample above the HUD had zero vertical changes. The updated run recorded at least 4,142 in every sampled frame. These checks catch a flat or missing layer. They cannot rule out timing artifacts in other scenes. Offline Chrome also reached all three checkpoints with keyboard input in the single-file build.

**WWF WrestleMania – The Arcade Game (USA).** The Genesis layer drew the arena and stat text while the master SH-2 waited for an interval interrupt before swapping 32X buffers. The game sets the timer to `$F4` with a divisor of 64. After 768 SH-2 clocks the timer requests priority 4, vector `$42`. The handler can now finish the swap.

The local `mars-wrestlemania.mjs` probe compares the final picture with the Genesis image before composition. After 1,950 frames without input, the 32X changed 9,744 pixels inside Razor Ramon’s portrait and 4,032 in the logo area. After 2,700 frames the two wrestler regions contained 1,573 and 1,445 changed pixels. The `--play` route presses Start every 75 frames from 150 through 675 and A from 750 through 1,275, holding each press for five frames. After 1,440 frames both wrestlers appeared in a player-controlled match. Offline Chrome showed identical pictures in the preview and standalone app at four points during the demo, including the stat card and the ring.

**Knuckles’ Chaotix (Japan, USA).** During the first stage the 68000 wrote `$B489` to palette entry zero at `$A15200` while PEN was clear. Dropping that write left the through bit clear. The opaque black 32X background then covered the intact Genesis stage. Waiting for PEN lets the game set the priority bit before the next line. The mixer still treats entry zero as a real color.

Both offline builds showed the stage, player and HUD. In a 320 × 136 strip below the HUD, 33,567 pixels were nonblack before movement and 35,331 after 90 frames of Right. The two builds produced identical RGBA hashes at both checkpoints. Slot 6 reproduced the first image exactly after a page reload and cartridge reselection.

The local `mars-chaotix.mjs` check counts nonblack pixels outside the HUD after entering the first stage with Data 1. The extended `--save` route uses controller inputs for 39,215 frames, checks the scene across palette changes and verifies [cartridge progress](#cartridge-save-checks) in a second session. The development run used checkpoints to replay sections of the route. The battery reload starts from a fresh boot.

Seven more cartridges ran for 480 frames each after built-in startup with no processor faults. The probe pressed Start for five frames every 75 frames from 150 through 375. These short runs establish the last visible screen. They provide no coverage of later levels or menus.

| Cartridge | Timing | Screen at the end of the run |
| --- | --- | --- |
| After Burner Complete | NTSC | Stage 1, aircraft carrier |
| Darxide | PAL | Language selection, English |
| Mortal Kombat II | NTSC | Acclaim logo |
| NBA Jam Tournament Edition | NTSC | Legal notice |
| Pitfall – The Mayan Adventure | NTSC | Big Bang / Zombie logos |
| Primal Rage | NTSC | Time Warner logo |
| Space Harrier | NTSC | Stage 1, Moot |

Offline Chrome checks in the preview and the single-file build exercised all three generated video modes, pause, reset, cancellation during BIOS startup, invalid cartridge recovery and switching back to Genesis.

## 32X audio

The [PWM unit](../src/mars/pwm.ts) shares [pulse ports](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=27) between the 68000 at `$A15130` and the SH-2s at `$20004030`. Each side queues three pulse widths. A mono write feeds both queues. When full, the model replaces the oldest pending pulse. When empty, it holds the last output. The routing bits select the same channel, the opposite channel or silence. Compare the [jgenesis](https://github.com/jsgroth/jgenesis/blob/master/backend/s32x-core/src/pwm.rs) and [PicoDrive](https://github.com/notaz/picodrive/blob/master/pico/32x/pwm.c) implementations.

- **Clock.** Count the [pulse period](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=59) in SH-2 clocks using `(CYCLE - 1) & 4095`. A register value of 1 stops the clock. The [scheduler](../src/mars/processors.ts) processes each edge before the next instruction at or beyond its deadline.
- **Requests.** The [SH-2 control bits](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=34) set a timer interval of 1–16 periods, with zero selecting 16. Each processor masks and acknowledges level 6, vector 67 independently. A write to `$2000401C` clears its request. DREQ1 can trigger a channel 1 transfer even with the interrupt masked. Tests cover a word to the mono port and a longword to the stereo pair.
- **Mix.** Convert output edges to master ticks. The [mixer](../src/mixer.ts) integrates the held level over an output sample, removes DC with a 20 Hz filter and adds each channel to Genesis FM and PSG. The PWM gain of 0.35 is provisional. Split and uninterrupted updates produced identical 44.1 kHz stereo samples under PAL and NTSC timing.

The interactive replays recorded 118,633 PWM interrupts in Doom and 229,615 in Virtua Fighter. Doom’s first room is mostly quiet while turning in place. A separate 1,170-frame run with movement and action buttons recorded 33,826 changes in the left PWM level. Virtua Racing Deluxe wrote pulses during the intro and produced 46,540 edges with distinct left and right levels. The race itself had no new pulse writes in this run.

## Timing and performance

The [Genesis timing code](../src/videoTiming.ts) expresses active transfer slots relative to the horizontal interrupt and evenly spaces blanked slots as an approximation. The original [VDP timing notes](https://github.com/ZeroGlitchX/ts-GEN/blob/2b64feeb1752153ba51002d123eac0e107260354/docs/TECHNICAL.md#video) explain the rates and their sources. Keep this approximation visible when diagnosing scanline differences.

The current machine derives master ticks from the 68000 clock. One 68000 cycle takes seven master ticks and one Z80 cycle takes fifteen. [Region selection](../src/region.ts) supplies the master frequency and line count.

The [Renesas SH-1/SH-2/SH-DSP Software Manual](https://www.renesas.com/en/document/mas/sh-1sh-2sh-dsp-software-manual) is the reference for the integer instruction set, delay slots, status flags and exception handling. The interpreter counts core clocks separately from external waits. The scheduler runs each SH-2 at three clocks per seven Genesis master ticks. It derives deadlines from absolute time and carries instruction overshoot forward. Ordinary execution selects the next ready CPU, with the master winning ties. A held processor accrues no work.

The [scheduler](../src/mars/processors.ts) can calculate part of a register countdown when all instructions hit the same private cache line and no interrupt or DMA needs service. It leaves the final iteration to the interpreter. The other processor runs one instruction or DMA grant at a time, and each step can shorten the PWM deadline. A shared read always runs through the bus decoder. See the [countdown conditions](POTENTIAL_OPTIMIZATIONS.md#what-qualifies).

The [interrupt sampler](POTENTIAL_OPTIMIZATIONS.md#interrupts-and-shared-reads) reuses the CPU’s last level and vector until a source changes. Internal timers, DMA interrupts and division interrupts still require checks on every step while enabled. A restored CPU preserves its saved pins and recalculates them on its next step. No additional state enters the snapshot.

A shared reservation charges one slot per 16-bit external transfer, including cache fills. Communication accesses are visible at instruction boundaries. This approximates contention between the two SH-2s. It leaves pipeline stalls, individual ROM and SDRAM wait states, and exact arbitration with the 68000 for later timing tests.

The [SH7604 hardware manual](https://antime.kapsi.fi/sega/files/sh7604.pdf) describes the implemented peripheral subset.

- Each CPU has a private 4 KiB write-through cache with 16-byte lines, two- and four-way modes, replacement controls and purge operations. A write through an uncached alias or the other CPU can leave an old line visible. The cache uses access order for replacement. Address-array programming is pending.
- The free-running counter supports the three internal prescalers, compares, overflow and interrupt priorities. External clock edges and input capture are pending.
- Each [SH7604 watchdog timer](https://antime.kapsi.fi/sega/files/sh7604.pdf#page=337) supports keyed word writes, eight clock divisors and read-before-clear overflow flags. Interval mode uses the programmed [IPRA priority and VCRWDT vector](https://antime.kapsi.fi/sega/files/sh7604.pdf#page=105). Watchdog mode sets the reset status and stops the timer. Chip reset output and standby recovery remain unimplemented.
- Each CPU has its own [signed division unit](https://antime.kapsi.fi/sega/files/sh7604.pdf#page=305). A write to `$FFFFFF04` starts 32-bit division. Writing the low 32 bits at `$FFFFFF14` after the high 32 bits at `$FFFFFF10` starts 64-bit division. For a signed 32-bit dividend or a sign-extended equivalent, use truncating division and remainder. Wider dividends still use BigInt. Unrelated instructions can run during the 39 clocks, or six on overflow. Further division register access waits. The result aliases at `$FFFFFF18` and `$FFFFFF1C` agree with [jgenesis](https://github.com/jsgroth/jgenesis/blob/master/cpu/sh2-emu/src/divu.rs). Overflow sets the flag and can request an interrupt. The model saturates the quotient and clears the remainder in both cases. Partial results on interrupt-enabled overflow remain approximate.
- Each CPU has two auto-request DMA channels, completion interrupts and address alignment checks. Channel 0 also accepts [external requests from the 68000](#transfers-from-the-68000). Command interrupts have separate enables and acknowledgement. Both processors also handle horizontal, vertical and [PWM interrupts](#32x-audio). Channel 1 accepts external PWM requests.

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

Games can execute more instructions, use different access patterns and exceed the host frame budget. The browser limits catch-up to 1.1 frame intervals per callback for 32X cartridges. A slow host can fall behind real time.

### Milestone 4 measurements

The local probe `node scripts/mars-profile.mjs 32x-roms` counts operations on both SH-2s for 120 frames per game. Build first. It follows the [gameplay input sequences](#gameplay-checks) using built-in startup. These Node.js 22.22.1 counts describe the workload before enabling PWM. The timing probe below runs separately without those counters.

| Game and frames | SH-2 steps per frame | DMA grants | DIVU eligible / total | DMUL per frame | MAC per frame | Same-line opcode hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Doom 850–969 | 277,167 | 0 | 7,207 / 10,067 (71.6%) | 98 | 0 | 0% |
| Virtua Fighter 980–1099 | 518,592 | 0 | 1,274 / 49,389 (2.6%) | 911 | 6,409 | 59.8% |
| Virtua Racing Deluxe 1500–1619 | 494,166 | 51,200 | 3,277 / 74,333 (4.4%) | 1,051 | 5,854 | 59.3% |

Steps include DMA grants. Grant and division counts cover the entire sample. Same-line hits count opcode cache hits in the same 16-byte line as that processor’s previous fetch, divided by all opcode fetches. Doom made no opcode cache lookups in this sample. Eight sequential 16-bit instructions fit a line, but real programs also branch, bypass the cache and execute from cache RAM.

Run `node scripts/mars-timing.mjs 32x-roms` after building, with Playwright available to Node. In headless Chrome 159.0.8154.58 on an AMD Ryzen 7 260 with Radeon 780M, each 120-frame sample includes emulation and draining 48 kHz stereo audio. It excludes the canvas and Web Audio scheduling. The table reports one warm run per game with PWM active, using the same frame windows as above.

| Game | Median | 95th percentile | Stereo sample pairs |
| --- | ---: | ---: | ---: |
| Doom | 14.4 ms | 14.8 ms | 96,124 |
| Virtua Fighter | 23.0 ms | 24.2 ms | 96,124 |
| Virtua Racing Deluxe | 22.6 ms | 23.1 ms | 96,123 |

Only Doom met the 16.7 ms NTSC frame budget in this sample. The intermediate Virtua Fighter builds isolate the cost of each change. Small differences may be run-to-run variation.

| Cumulative change with PWM active | Median | 95th percentile |
| --- | ---: | ---: |
| Instruction-level reference | 26.7 ms | 28.0 ms |
| Skip inactive DMA and internal interrupt checks | 25.6 ms | 26.1 ms |
| Exact 16-bit partial products and narrow division | 24.3 ms | 24.9 ms |
| Remember the last cache line inside the general lookup | 24.6 ms | 25.2 ms |
| Check the tag directly during SDRAM instruction fetch and read cache RAM directly | 23.0 ms | 24.2 ms |

[Peripheral enables](../src/mars/shDevices.ts) refresh on relevant register writes, DMA completion, address errors and reset. External interrupts are still checked on every step. [DMUL and MAC](../src/mars/sh2.ts) preserve carries and saturation against a BigInt reference over 12,000 input pairs. The [fetch shortcut](../src/mars/processors.ts) checks the live tag, updates replacement order and retains big-endian reads. Tests cover eviction by data reads, purge, way changes and reset.

The Milestone 4 build matched the unoptimized PWM reference across all 3,982 frames of the three [gameplay replays](#gameplay-checks). Checks compared hashes of every frame and audio block, SH-2 exception and interrupt traces including clock and PC, and final registers, SDRAM and communication bytes. Experimental 16- and 32-cycle slices both changed the interrupt trace and audio by frame 22 in Virtua Fighter, even though the video still matched. Milestone 4 retained instruction-by-instruction scheduling. The [Milestone 6.2 comparison](POTENTIAL_OPTIMIZATIONS.md#milestone-62-sh-2-interrupts-and-polling) covers later changes.

### Live audio

The [browser](../src/browser.ts) measures how much 32X audio the mixer produces per second of Web Audio time. It smooths that estimate and corrects for the amount already queued. Through Milestone 6.4 the browser adjusted the Web Audio playback rate directly. In one Big Forest race that rate had a median of 0.890, which lowered a 440 Hz note to about 392 Hz even with a healthy queue.

The current build plays every buffer at its original sample rate. When the 32X falls behind, [AudioStretch](../src/audioStretch.ts) finds a nearby segment with a similar waveform on both channels and crossfades into it for up to 6 ms. Each splice ends at the original block boundary in the input. Corrections carry across callbacks to limit drift. Full-speed blocks pass through unchanged. Pausing, resetting or changing cartridges discards the history. Only the browser holds this extra audio. It never enters save states or changes the game clock.

This keeps steady notes close to their original pitch. Tempo and the timing of sound effects still follow the game. At large slowdowns, short repetitions can be audible, especially on percussion. Genesis-only playback bypasses the stretcher.

**FM synthesis.** The shared [YM2612](../src/ym2612.ts) now scales operator modulation to 4,096 phase steps per normalized unit, up from 512. This corresponds to a signed 14-bit operator result shifted right once before the 10-bit phase lookup. Feedback uses the previous two samples with a separate shift of `10 - FB` when enabled. See [Nuked OPN2](https://github.com/nukeykt/Nuked-OPN2/blob/master/ym3438.c) and [ymfm](https://github.com/aaronsgiles/ymfm/blob/main/src/ymfm_fm.ipp). This changes the tone of modulated instruments for both cartridge types. Envelope and analog output modeling remain approximate.

**Verification.** In the local development workspace, `node scripts/mars-reference.mjs fm` compares video, processor timing, sample counts and ordered interrupt and exception entries against v1.0.0. It also checks a separate digest covering the corrected audio and states. The `check` and `quick` commands use the [v1.1.0 reference](POTENTIAL_OPTIMIZATIONS.md#v110-performance-baseline) for future comparisons. Across 3,982 gameplay frames and 1,200 mid-frame replay frames, 3,117 audio blocks changed. The other frame checks matched. All ten v1.0.0 saves loaded and re-saved byte for byte and produced repeatable results over 120 subsequent frames each. The save format is unchanged.

**Live check after Milestone 6.4.** One offline Chrome run per game measured the single-file player. The probe estimates game speed from the time passed to each emulation update, since the stretched buffer length now includes extra samples. The playback rate column measures the multiplier on each Web Audio source. Neither metric measures speaker output.

| Game | Blocks | Game speed | Canvas FPS | Playback rate | Late / overlap / restart |
| --- | ---: | ---: | ---: | ---: | ---: |
| Virtua Racing Deluxe, Big Forest | 360 | 86.2% | 50.68 | 1.000 | 0 / 0 / 0 |
| Virtua Fighter | 240 | 82.7% | 48.48 | 1.000 | 0 / 0 / 0 |
| Doom | 240 | 99.9% | 59.97 | 1.000 | 0 / 0 / 0 |

At a simulated 89% game speed, a 440 Hz test tone measured 440.2 Hz and a 65 Hz tone measured 65.2 Hz over about three seconds of input at 48 kHz. These are zero-crossing estimates. They do not establish a hardware match for music or engine effects.

**Original Milestone 4 measurements**

| Offline browser check | Measured blocks | Median playback rate | Late blocks |
| --- | ---: | ---: | ---: |
| Virtua Fighter, fixed-rate comparison | 180 | 1.000 | 21 |
| Virtua Fighter, adaptive rate, single-file build | 240 | 0.709 | 0 |
| Doom, adaptive rate, preview | 300 | 1.000 | 0 |

The two adaptive samples had no queue restarts or overlaps. A late block means submission after the previous block’s scheduled end. This measures the browser queue only. The [Genesis reference](#milestone-0-measurements) still produced its original 121-frame digest with zero late blocks across 600 live updates.

To repeat the live checks in the development workspace, build both pages with `npm run build`, supply the local cartridges and make Playwright available to Node. The last two arguments are the warm-up and measurement lengths in audio blocks. The probes use separate offline contexts.

```sh
node scripts/mars-audio.mjs index.html Doom 830 300
node scripts/mars-audio.mjs dist/ts-32X.html "Virtua Fighter" 960 240
node scripts/mars-audio.mjs dist/ts-32X.html "Virtua Racing Deluxe" 1500 360
node scripts/mars-saves.mjs
```

## Shared resources and state

The browser uses `32x_` keys for preferences and battery data and `ts-32X` for IndexedDB slots. The [binary state codec](../src/state.ts) keeps the existing `ts-GEN` formats for Genesis snapshots and battery data. 32X snapshots have a separate version tag.

### Cartridge save checks

The [adapter](../src/mars/adapter.ts) exposes the selected board’s battery through the [machine API](../src/genesis.ts). [Startup](../src/main.ts) restores the battery before the first cartridge instruction. The [progress controls](../src/progress.ts) attach it after successful startup and flush changes every second, at pause, on reset, on cartridge changes, on eject and on page hide. In local storage the key is `32x_battery/<ROM SHA-256>-32x`.

- **Serial EEPROM.** The local NBA Jam T.E. cartridge identifies as `T-8104B` and declares `RA` type `$E840`. Its [Acclaim board](../src/eeprom.ts) has 512 bytes. Serial detection precedes parallel RAM detection. A bus test wrote two bytes, started an uncommitted write and verified that a fresh instance restored just the two committed bytes. An instrumented browser check used a test marker in the real cartridge’s EEPROM buffer. A separate record-keeping test entered `ABC` in the game and shortened the quarter clock in temporary emulated RAM. The unmodified game wrote a record when the match ended. After importing the resulting battery into fresh offline profiles and reloading the cartridge, both builds showed `ABC` with zero wins and one loss in **Options → View / Delete Records**. This verifies the record path without testing full-length quarters.
- **Parallel SRAM.** The adapter uses the [Genesis board validator](../src/boards.ts) to check the type, range and byte lanes. Bit 0 at `$A130F1` selects RAM and bit 1 blocks writes. A generated cartridge with odd-byte `$F820` RAM at `$200001–$2003FF` exercises the [RV and banked windows](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=16), overlapping ROM and write protection. A second test shares both lanes with the SH-2s when [RV](https://consolemods.org/wiki/images/e/e9/32X_Hardware_Manual_1994_Sega_text.pdf#page=18) is clear. The local Knuckles’ Chaotix cartridge confirms the same odd-byte address range, consistent with [MAME’s board list](https://github.com/mamedev/mame/blob/master/hash/32x.xml).
- **Knuckles’ Chaotix.** The `MK-84503-00` image declares `RA` type `$F820` at `$200001–$2003FF`, giving 512 bytes on the odd lane. With built-in startup, select Data 1 and Auto. After clearing Isolated Island with 47 rings, the game changed 14 bytes across two matching 256-byte halves. A fresh machine loaded just the battery save. Data 1 showed 9 minutes 51 seconds and all five attractions at Level 1. Resuming through Player Select reached the Exit and Play signs at World Entrance. A separate run with 107 rings reached the 3D Special Stage.

In both offline browser builds the generated SRAM counter and the NBA Jam marker survived reset, eject and a fresh page load. A damaged battery stayed untouched. An older numbered slot restored the SRAM control latch and write protection while keeping newer progress. An EEPROM transaction test restored the bus phase and pending page. On a protected load, a later STOP commits only those queued bytes whose original value still matches current storage.

### 32X snapshots

The `ts-32X/state/2` format starts with a SHA-256 checksum. Version 1 slots still load with both watchdog timers reset. A slot saved while WrestleMania was waiting for the missing interrupt can remain stuck. Restart that cartridge before making a new save. Genesis slots and cartridge battery formats are unchanged. The [loader](../src/genesis.ts) verifies the version, normalized ROM identity, region, sample rate and startup method. Local firmware sets use a digest of the three images in vector, master and slave order. Slots use the same identifiers. Firmware is supplied by the active session. Only an override of the writable horizontal interrupt vector needs to be saved.

A load constructs a separate machine without running its reset sequence. It validates device fields, deadlines and the exact payload length before replacing the running machine. A failed load leaves the current machine and battery intact. The browser always preserves the active cartridge battery. The core also allows a full restore for deterministic replay.

| Component | State needed to resume |
| --- | --- |
| [SH-2 pair](../src/mars/processors.ts) | Registers, pending branch and interrupt state, sleep, instruction and cycle counters, shared bus reservation, overshoot and each processor’s next clock |
| [On-chip devices](../src/mars/shDevices.ts) | Cache data, tags, replacement order, last fetch, free-running timer, watchdog deadline and overflow reads, division completion, DMA channels and bus yield. Interrupt and DMA enables are recalculated from registers. |
| [Adapter](../src/mars/adapter.ts) | SDRAM, communication ports, system registers, bank controls, DREQ0 FIFO including staged high byte, board latches and serial transaction |
| [Video](../src/mars/videoMemory.ts) | Both banks, palette, pending selection, fill target and progress, next beam event, latched colors and priority. A 256-dot Genesis line keeps its expanded 320-dot output pitch. |
| [PWM](../src/mars/pwm.ts) and [mixer](../src/mixer.ts) | Pulse queues, held levels, timer, DREQ1, next pulse and the partial sample and filter history. Undrained samples survive. The browser discards its old playback queue. |

**Replay check.** With built-in startup, run to the listed frame and advance another 5.13 ms. Save, run 120 frames, load and repeat the inputs. The two runs matched the SHA-256 digests of the full RGBA and stereo sample streams, the SH-2 interrupt and exception trace and the final serialized machine. A separate check compared the immediate re-save byte for byte. These checks test determinism within this emulator.

| Cartridge | Mode | First frame | SH-2 exception and interrupt entries per run |
| --- | --- | ---: | ---: |
| Doom | NTSC | 850 | 14,767 |
| Virtua Fighter | NTSC | 980 | 22,090 |
| Virtua Racing Deluxe | NTSC | 1,500 | 0 |
| Darxide | PAL | 380 | 13,329 |
| Space Harrier | NTSC-J override | 420 | 32,336 |
| NBA Jam T.E. | NTSC | 1,620 | 33,188 |
| Knuckles’ Chaotix | NTSC | 1,050 | 44,062 |
| Sangokushi IV | NTSC-J | 480 | 44,231 |
| Stellar Assault | PAL | 540 | 238 |
| WWF WrestleMania – The Arcade Game | NTSC | 1,440 | 9,329 |

**Version 1 compatibility.** For each of the 14 local cartridges, the previous build produced a save just after the SH-2 handshake. The current build loaded each one, reproduced the next frame and audio block, then wrote and reloaded a byte-identical version 2 snapshot.

**Timing after load with version 1 snapshots.** Offline Chrome 159.0.8154.58 on the Ryzen 7 260 saved and loaded once at the start of each [120-frame timing window](#milestone-4-measurements), then timed core execution and audio draining. The two Virtua titles still exceeded the NTSC frame budget. These are individual runs. The save and load timings exclude IndexedDB and presentation.

| Game | State bytes | Save | Load | Median frame | 95th percentile |
| --- | ---: | ---: | ---: | ---: | ---: |
| Doom | 971,727 | 6.3 ms | 5.5 ms | 14.5 ms | 14.8 ms |
| Virtua Fighter | 971,719 | 6.4 ms | 5.4 ms | 24.1 ms | 25.1 ms |
| Virtua Racing Deluxe | 971,904 | 6.6 ms | 5.3 ms | 23.2 ms | 23.9 ms |

### Region and startup checks

[Region selection](../src/region.ts) keeps US NTSC for US-compatible images, selects PAL for European-only images and identifies Japanese-only 32X headers as domestic NTSC. Japan and the US use the same clock and 262 scanlines. The [version port](../src/io.ts) distinguishes domestic and export hardware at `$A10001`, following [Sega’s software manual](https://nemesis.hacking-cult.org/MegaDrive/Documentation/GenesisSoftwareManual.pdf#page=143). The model returns `$20` for Japan, `$A0` for the US and `$E0` for PAL export hardware.

All 14 local cartridges passed cold boot, reset and a snapshot immediately after the two SH-2 replies with both built-in startup and the local US BIOS set. Each first frame, audio block and resulting state matched after restore. Darxide and Stellar Assault ran with PAL timing. Sangokushi IV selected NTSC-J from its Japanese-only header. Space Harrier used the core’s `region: "japan"` override with a dual-region cartridge and built-in startup. Only US BIOS files were available. Japanese and European BIOS sets remain untested.

### Offline release checks

The preview and single-file build each restored the exact Sunset Gate image from a quick state and a numbered slot. The slot survived page reload and restored while paused and while playing. A simulated USB controller remap survived reload. Checks also covered switching to Genesis, corrupt slots, per-cartridge isolation and battery preservation. The [standby screenshot](console.png) matched both fresh captures at 1280 × 720. The [Genesis baseline](#milestone-0-measurements) reproduced the original 121-frame digest with zero late audio submissions in 600 updates.

For the original release, an isolated build with only the source, HTML, CSS, assets, dependencies, configuration and packaging script produced a byte-identical preview bundle and 253,288-byte standalone app. SHA-256 for the local HTML was `11fbdd1fc309a0d07e59bcc33c25b24fbe9d80d8fcdea3f40bff5318a552f1d8`.

In the development workspace, build first and run the following with local files and Playwright available. The second startup command looks for all three BIOS files in the supplied directory.

```sh
npm run build
node scripts/mars-startup.mjs 32x-roms
node scripts/mars-startup.mjs 32x-roms bios
node scripts/mars-replay.mjs 32x-roms
node scripts/mars-chaotix.mjs 32x-roms
node scripts/mars-chaotix.mjs 32x-roms --save
node scripts/mars-wrestlemania.mjs 32x-roms
node scripts/mars-wrestlemania.mjs 32x-roms --play
node scripts/mars-timing.mjs 32x-roms
node scripts/mars-saves.mjs
node scripts/mars-offline.mjs
```

## Checking results

Start with Sega’s manual and Renesas instruction tables. Check scanned diagrams when OCR is unclear. Use [ares](https://ares-emu.net/) and [PicoDrive](https://github.com/notaz/picodrive) for independent comparisons. Record the reference version, region, firmware, input sequence and first differing event. Leave disagreements open until a targeted test or hardware capture resolves them.
