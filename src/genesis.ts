/** Assembles a Genesis or 32X cartridge session and manages cartridge saves and whole-machine snapshots. */
import { hash } from "fast-sha256";
import { parseCartridge, type LoadOptions, type RomInput } from "./cartridge.js";
import { cartridgeBoard } from "./boards.js";
import { CartridgeMemory } from "./cartridgeMemory.js";
import type { MarsFirmware } from "./mars/boot.js";
import { MarsAdapter } from "./mars/adapter.js";
import { Machine, type Hooks } from "./machine.js";
import { JAPAN, selectMarsTiming, selectTiming, type Region, type Timing } from "./region.js";
import { State } from "./state.js";

export type { Trace } from "./machine.js";

interface BootOptions extends LoadOptions {
    region?: Region;
    firmware?: MarsFirmware;
}

function assemble(image: ReturnType<typeof parseCartridge>, timing: Timing, hooks: Hooks, state?: State, firmware?: MarsFirmware) {
    if (firmware && !image.info.mars) throw new Error("32X firmware requires a 32X cartridge");
    const adapter = image.info.mars
        ? new MarsAdapter(image.rom, timing, firmware, cartridgeBoard(image.info, image.rom))
        : undefined;
    const memory = adapter ?? new CartridgeMemory(image.info, image.rom);
    const core = new Machine({ timing, memory }, hooks, state);
    if (adapter) adapter.pwm.output = (tick, left, right) => core.audio.writePWM(tick, left, right);
    return { image, adapter, memory, core, firmware };
}

function boot(input: RomInput, options: BootOptions, hooks: Hooks) {
    const image = parseCartridge(input, options);
    const select = image.info.mars ? selectMarsTiming : selectTiming;
    const machine = assemble(image, select(image.info.header?.region, options.region), hooks, undefined, options.firmware);
    // A restore rebuilds the immutable boot ROMs. Keep the caller's buffers out of that path.
    if (options.firmware) {
        const { vectors, master, slave } = options.firmware;
        machine.firmware = {
            vectors: new Uint8Array(vectors), master: new Uint8Array(master), slave: new Uint8Array(slave)
        };
    }
    return machine;
}

/** Cartridge entry point. The host owns file I/O and any trace storage. */
export class Genesis {
    private machine: ReturnType<typeof boot>;
    private readonly hooks: Hooks;

    constructor(input: RomInput, options: BootOptions & Hooks = {}) {
        const { trace, soundTrace, transferTrace, videoTrace, sampleRate } = options;
        this.hooks = { trace, soundTrace, transferTrace, videoTrace, sampleRate };
        this.machine = boot(input, options, this.hooks);
    }

    get cartridge() { return this.machine.image.info; }
    get adapter() { return this.machine.adapter; }
    get timing() { return this.machine.core.timing; }
    get cpu() { return this.machine.core.cpu; }
    get bus() { return this.machine.core.bus; }
    get audio() { return this.machine.core.audio; }
    get vdp() { return this.machine.core.vdp; }
    get masterTicks() { return this.machine.core.masterTicks; }

    step() { return this.machine.core.step(); }
    runFrame() { return this.machine.core.runFrame(); }
    runTicks(ticks: number) { this.machine.core.runTicks(ticks); }
    runMilliseconds(elapsed: number) { this.machine.core.runMilliseconds(elapsed); }
    scheduleDMA(start: number, ticks: number) { this.machine.core.scheduleDMA(start, ticks); }

    loadROM(input: RomInput, options: BootOptions = {}): void {
        // Install only after both header validation and reset-vector reads succeed.
        this.machine = boot(input, options, this.hooks);
    }

    get saveKey(): string {
        return this.cartridge.sha256 + "-" + this.cartridge.mapper;
    }

    get standard() { return this.timing === JAPAN ? "NTSC-J" : this.timing.standard; }

    /** Keep battery data shared, but isolate slots with incompatible boot ROMs and clocks. */
    get slotKey(): string {
        if (!this.adapter) return this.saveKey;
        return [this.saveKey, this.standard, this.audio.sampleRate, this.bootId].join("/");
    }

    private get bootId(): string {
        const bios = this.machine.firmware;
        if (!bios) return "built-in";
        const digest = hash(new Uint8Array([...bios.vectors, ...bios.master, ...bios.slave]));
        return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
    }

    /** Persistent cartridge data excludes port latches and pending EEPROM writes. */
    saveBattery(): Uint8Array | undefined {
        const bytes = this.machine.memory.battery;
        if (!bytes) return undefined;
        const state = new State("battery", this.saveKey);
        state.block(bytes);
        return state.finish();
    }

    loadBattery(data: Uint8Array): void {
        const bytes = this.machine.memory.battery;
        if (!bytes) throw new Error("No battery memory on this cartridge");
        if (!(data instanceof Uint8Array)) throw new Error("Invalid battery save");
        const state = new State("battery", this.saveKey, data);
        const candidate = new Uint8Array(bytes.length);
        state.block(candidate);
        state.finish();
        bytes.set(candidate);
    }

    private snapshot(source?: Uint8Array): State {
        const state = new State(this.adapter ? "32x" : "state", this.saveKey, source);
        state.expect(this.standard + "/" + this.audio.sampleRate, "Different video region or audio sample rate");
        if (this.adapter) state.expect(this.bootId, "Different 32X BIOS set or startup method");
        return state;
    }

    saveState(): Uint8Array {
        if (this.cpu.fault) throw new Error("Cannot save a stopped machine");
        const state = this.snapshot();
        this.machine.core.syncState(state);
        return state.finish();
    }

    /** Validate on a separate machine. Preserve the active hooks and immutable cartridge image. */
    loadState(data: Uint8Array, { preserveBattery = false } = {}): void {
        if (!(data instanceof Uint8Array)) throw new Error("Invalid save state");
        const state = this.snapshot(data);
        const candidate = assemble(this.machine.image, this.timing, this.hooks, state, this.machine.firmware);
        state.finish();
        if (candidate.adapter && this.adapter) {
            candidate.adapter.onCommunicationRead = this.adapter.onCommunicationRead;
            candidate.adapter.onCommunicationWrite = this.adapter.onCommunicationWrite;
        }
        const battery = this.machine.memory.battery;
        if (preserveBattery && battery) {
            candidate.memory.board?.protectPendingWrites?.(battery);
            candidate.memory.battery!.set(battery);
        }
        this.machine = candidate;
    }
}
