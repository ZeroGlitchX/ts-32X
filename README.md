# ts-32X

A browser emulator for the Sega 32X, built in TypeScript on the Genesis core from [ts-GEN](https://github.com/ZeroGlitchX/ts-GEN/tree/2b64feeb1752153ba51002d123eac0e107260354). The goal is a self-contained HTML app with no WebAssembly or native emulator core.

**Milestone 4 complete.** The preview runs Genesis and 32X cartridges, combines [both video layers](docs/TECHNICAL.md#video-checks) and mixes [stereo PWM](docs/TECHNICAL.md#32x-audio) with Genesis sound. [Gameplay checks](docs/TECHNICAL.md#gameplay-checks) reach Doom’s first room, the first fight in Virtua Fighter and a race in Virtua Racing Deluxe. Demanding games can run below full speed. On 32X the browser slows audio playback along with the game, which lowers the pitch.

[Milestones](docs/PLAN.md) · [Architecture and hardware manuals](docs/TECHNICAL.md) · [Gameplay performance](docs/TECHNICAL.md#milestone-4-measurements)

![ts-32X with the canyon racing standby screen, six-button deck and emulator controls](docs/console.png)

## Run the preview

Use Node.js 22 and npm. From the project root, run

```sh
npm ci
npm run typecheck
npm run build
```

Open [index.html](index.html) in a browser. Choose a file or drop it on the display. Rebuild after changing the TypeScript source.

- **Genesis** — Load a `.md`, `.bin` or `.smd` cartridge to play.
- **32X** — Load a `.32x` cartridge to start the machine. The loader also recognizes 32X headers in the other supported formats. Startup now continues directly into video. Some cartridges take several seconds to draw their first picture. Hover over the cartridge details to see the boot method and both SH-2 entry points.

The console includes three- and six-button controls, Gamepad setup, Pixel / Smooth / CRT filters, volume, mute, pause, reset and eject. Browser settings and saves stay separate from ts-GEN.

**In-game saves** for supported SRAM and EEPROM cartridges persist in browser storage. Reopen the same ROM in the same browser profile and app location to continue. Clearing site data removes those saves. Save slots and quick states currently work only with Genesis cartridges. [Save checks and limits](docs/TECHNICAL.md#cartridge-save-checks) cover the difference.

## Optional 32X BIOS files

Loading a cartridge by itself uses original [SH-2 startup programs](src/mars/boot.ts) included in the emulator. To run your own BIOS dumps, select or drop **four files together**. Include the cartridge, the 256-byte 68000 vector ROM, the 2,048-byte master SH-2 BIOS and the 1,024-byte slave SH-2 BIOS. The app checks sizes and reset vectors. BIOS execution takes longer while the processors initialize memory and check the cartridge.

The BIOS files stay in memory for that session, including Reset. Eject or load another cartridge to clear them. The app never uploads them or saves them in browser storage.

## Local files

Keep your own cartridge dumps in `32x-roms/` and any firmware in `bios/`. No games or firmware are included. Git also ignores `scripts/`, `tests/`, dependencies and generated output.

The preview builds from the tracked files alone. The development workspace also has local tools for `npm test`, diagnostics and `npm run build:app`, which produces `dist/ts-32X.html`. Those commands require the corresponding local tools. There is no 32X release yet.
