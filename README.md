# ts-32X

A browser emulator for the Sega 32X, built in TypeScript on the Genesis core from [ts-GEN](https://github.com/ZeroGlitchX/ts-GEN/tree/2b64feeb1752153ba51002d123eac0e107260354). The goal is a self-contained HTML app with no WebAssembly or native emulator core.

**Current status — Genesis baseline.** The preview runs Genesis cartridges (`.md`, `.bin` and `.smd`). **32X cartridges are not playable yet.** The first integrated boot test will use a small program to check that both SH-2 processors can communicate with the Genesis.

[Milestones](docs/PLAN.md) · [Architecture and hardware manuals](docs/TECHNICAL.md)

## Run the preview

Use Node.js 22 and npm. From the project root, run

```sh
npm ci
npm run typecheck
npm run build
```

Open [index.html](index.html) in a browser. Choose a Genesis cartridge or drop it on the display. Rebuild after changing the TypeScript source.

The inherited console includes three- and six-button controls, Gamepad setup, Pixel / Smooth / CRT filters, volume, mute, eject and save slots. This app keeps its own browser preferences, cartridge memory and save slots, separate from ts-GEN.

## Local files

Keep your own cartridge dumps in `32x-roms/` and any firmware in `bios/`. No games or firmware are included. Git also ignores `scripts/`, `tests/`, dependencies and generated output.

The preview builds from the tracked files alone. The development workspace also has local tools for `npm test`, diagnostics and `npm run build:app`, which produces `dist/ts-32X.html`. Those commands require the corresponding local tools. There is no 32X release yet.
