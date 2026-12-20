# ts-32X · Sega 32X

A browser emulator for the Sega 32X, built in TypeScript on the Genesis core from [ts-GEN](https://github.com/ZeroGlitchX/ts-GEN/tree/2b64feeb1752153ba51002d123eac0e107260354). The standalone build runs offline in a single HTML file with no WebAssembly or native emulator core.

**[v1.1.0](https://github.com/ZeroGlitchX/ts-32X/releases/tag/v1.1.0)** supports Genesis and 32X cartridges with [save states](#saving-progress). The emulator combines [both video layers](docs/TECHNICAL.md#video-checks) and mixes [stereo PWM](docs/TECHNICAL.md#32x-audio) with Genesis sound. [Gameplay checks](docs/TECHNICAL.md#gameplay-checks) cover the portraits and wrestlers in WWF WrestleMania, the scrolling stage in Knuckles’ Chaotix, Doom’s first room, the first fight in Virtua Fighter and a race in Virtua Racing Deluxe. Demanding games can run below full speed.

This release speeds up common SH-2 loops and Genesis background drawing. It corrects FM synthesis for both cartridge types. When 32X games slow down, [audio stretching](docs/TECHNICAL.md#live-audio) keeps the pitch steady while the tempo follows the game. Brief audio stutters can still occur.

[Milestones](docs/PLAN.md) · [Architecture and hardware manuals](docs/TECHNICAL.md) · [Performance baseline](docs/POTENTIAL_OPTIMIZATIONS.md#v110-performance-baseline)

![ts-32X with the canyon racing standby screen, six-button deck and emulator controls](docs/console.png)

## Play offline

[**Download ts-32X.html**](https://github.com/ZeroGlitchX/ts-32X/releases/latest/download/ts-32X.html) and open it in a browser. No installation or server is required. Choose **Load ROM** or drop your own cartridge image onto the display. The built-in startup programs let you play without [optional BIOS files](#optional-32x-bios-files).

- **Genesis** — Load a `.md`, `.bin` or `.smd` cartridge to play.
- **32X** — Load a `.32x` cartridge to start the machine. The loader also recognizes 32X headers in the other supported formats. Some cartridges take several seconds to draw their first picture. Hover over the cartridge details to see the boot method and both SH-2 entry points.

The console includes three- and six-button controls, Gamepad setup, Pixel / Smooth / CRT filters, volume, mute, pause, reset and eject. Browser settings and saves stay separate from ts-GEN.

## Saving progress

| Action | Controls | Storage |
| --- | --- | --- |
| Save or load a numbered slot | Choose slot 1–9 and click **Save** or **Load**. Press **Shift + 1–9** to save or **1–9** to load directly. | IndexedDB in this browser |
| Quick save or load | **F5** saves and **F8** loads. | Memory until you reload the page, eject or change cartridges |
| Save within a game | Use the game’s own save feature on supported SRAM and EEPROM cartridges. | Local storage, separate from slots |

Reopen the same ROM in the same browser profile and app location. 32X slots also require the same region, audio sample rate and startup method. If you used BIOS files, select the same set again. A check mark identifies an occupied slot. Loading a slot keeps newer in-game data and preserves pause. Clearing site data removes persistent saves. The app warns when storage is limited to the current tab.

[Save-state tests](docs/TECHNICAL.md#32x-snapshots) cover mid-frame restores, audio and interrupt replay. [Cartridge save checks](docs/TECHNICAL.md#cartridge-save-checks) cover battery-backed memory.

<details>
<summary>Saving a slot in the offline app</summary>

![The original Sunset Gate test pattern running with slot 2 saved](docs/snapshot.png)

</details>

## Inside ts-32X

![The 32X adapter connects the Genesis processors to two SH-2s. The emulator combines both video layers and mixes PWM with Genesis audio.](assets/32x-architecture.svg)

A 32X cartridge starts two SH-2 processors alongside the Genesis 68000 and Z80. The [scanline compositor](src/mars/scanline.ts) resolves priority between the two video layers. The [audio mixer](src/mixer.ts) adds the 32X stereo signal.

## Optional 32X BIOS files

Loading a cartridge by itself uses original [SH-2 startup programs](src/mars/boot.ts) included in the emulator. To run your own BIOS dumps, select or drop **four files together**. Include the cartridge, the 256-byte 68000 vector ROM, the 2,048-byte master SH-2 BIOS and the 1,024-byte slave SH-2 BIOS. The app checks sizes and reset vectors. BIOS execution takes longer while the processors initialize memory and check the cartridge.

The BIOS files stay in memory for that session, including Reset. Eject or load another cartridge to clear them. The app never uploads them or saves them in browser storage.

## Build from source

Use Node.js 22 and npm. From the root of a fresh clone of `main`, run

```sh
npm ci
npm run typecheck
npm run build
```

Open **`dist/ts-32X.html`** directly in a browser or copy it to another computer. The [packager](scripts/build-app.mjs) embeds the code, styles, font, artwork and license notices. The same offline page is available at `dist/app/index.html`.

For development, open [index.html](index.html). Run `npm run build:preview` to refresh just the preview after editing [src/](src/). Run `npm run build` to refresh the preview and both standalone files.

The existing `npm run build:app` command remains an alias for `npm run build`.

### Standby artwork

Edit the 320 × 224 [PNG master](assets/standby.png) and export [standby.webp](assets/standby.webp) at the same dimensions. You can choose your own compression in an image editor. For a lossless export, `npm run build:art` uses ImageMagick 7 with WebP support. It checks the dimensions and pixels before replacing the WebP.

Reload `index.html` to see an edited WebP. The preview reads it directly and the standalone packager embeds its bytes unchanged. Normal builds leave both assets untouched.

## Local files

Keep your own cartridge dumps in `32x-roms/` and any firmware in `bios/`. No games or firmware are included. The test suite and diagnostic scripts stay local. Git ignores these tools, dependencies and generated output.
