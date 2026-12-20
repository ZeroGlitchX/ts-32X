/** Maps the 32X cartridge, host control lines and shared memory on the Genesis bus. */
import type { State } from "../state.js";
import { firmwareView, type MarsFirmware } from "./boot.js";
import { MarsPwm } from "./pwm.js";
import { ShPair } from "./processors.js";
import type { Width as VideoWidth } from "../videoTiming.js";
import type { CartridgeBoard } from "../boards.js";
import type { Timing } from "../region.js";
import { MarsVideoMemory, videoAddress } from "./videoMemory.js";
import type { BootMemory, ReadKind, ReadMaster, WriteMaster } from "../memory.js";
import { SDRAM_SIZE } from "./header.js";

const ADEN = 1, RES = 2, REN = 0x80, FM = 0x8000;
const SYSTEM = 0xa15100;
const DREQ = 6, LENGTH = 0x10, FIFO = 0x12, CPU_WRITE = 4;
// From $A15100 through DREQ length. DMA execution belongs to the SH-2 controller.
const REGISTER_MASKS = [FM | RES | ADEN, 3, 3, 7, 0xff, 0xfffe, 0xff, 0xffff, 0xfffc];
const COMM = SYSTEM + 0x20;
type Width = 8 | 16;

function read(data: DataView, offset: number, width: Width): number {
    return width === 8 ? data.getUint8(offset) : data.getUint16(offset);
}

function write(data: DataView, offset: number, width: Width, value: number): void {
    if (width === 8) data.setUint8(offset, value);
    else data.setUint16(offset, value);
}

/** Every power cycle starts in the original Genesis map. */
export class MarsAdapter implements BootMemory {
    get battery() { return this.board?.battery; }
    readonly processors: ShPair;
    onCommunicationWrite?: (source: WriteMaster | "master" | "slave", offset: number, size: number) => void;
    onCommunicationRead?: (address: number, value: number, width: Width) => void;
    readonly video: MarsVideoMemory;
    readonly sdram = new Uint8Array(SDRAM_SIZE);
    readonly communication = new DataView(new ArrayBuffer(16));
    private readonly bankControl = new Uint8Array(8);
    readonly pwm = new MarsPwm();
    private readonly vectors = new DataView(new ArrayBuffer(256));
    private readonly rom: DataView;
    private readonly initialHint: number;
    private readonly system = new DataView(new ArrayBuffer(REGISTER_MASKS.length * 2));

    // DREQ0 uses two four-word banks. Only release a bank after the fourth read.
    private readonly fifo = new Uint16Array(8);
    private fifoHead = 0;
    private fifoCount = 0;
    private fifoHigh = 0;
    private tick = 0;

    constructor(rom: Uint8Array, timing: Timing, firmware?: MarsFirmware, readonly board?: CartridgeBoard) {
        this.video = new MarsVideoMemory(timing);
        this.rom = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
        this.system.setUint16(0, REN | RES);
        this.processors = new ShPair(this, this.rom, firmware);
        if (firmware) {
            this.vectors = firmwareView(firmware.vectors, 256);
            this.initialHint = this.vectors.getUint32(0x70);
            return;
        }
        // After ADEN the adapter redirects exceptions to six-byte cartridge jump slots.
        // The horizontal interrupt vector is programmable by the 68000.
        for (let n = 1; n < 48; n++) {
            if (n !== 28) this.vectors.setUint32(n * 4, 0x880200 + (n - 1) * 6);
        }
        this.initialHint = this.vectors.getUint32(0x70);
        // Cartridge bank service at $C0. The caller supplies the port in A1 and data in D0.
        // Keep execution in the vector window while RV temporarily moves the cartridge.
        const service = [
            0x08f9, 0, 0xa1, 0x5107, // BSET #0,RV
            0x1280,                   // MOVE.B D0,(A1)
            0x08b9, 0, 0xa1, 0x5107, // BCLR #0,RV
            0x4e75                    // RTS
        ];
        service.forEach((word, i) => this.vectors.setUint16(0xc0 + 2 * i, word));
    }

    syncState(s: State, tick: number) {
        if (s.loading) this.tick = tick;
        else if (tick !== this.tick) throw new Error("32X adapter is out of sync");
        s.block(this.system);
        s.block(this.bankControl);
        s.block(this.communication);
        s.block(this.sdram);
        // Only the horizontal interrupt vector is writable. BIOS contents stay session-local.
        const hint = this.vectors.getUint32(0x70);
        const override = s.optionalInt(hint === this.initialHint ? undefined : hint, 0xffffffff);
        if (s.loading && override !== undefined) this.vectors.setUint32(0x70, override);
        s.block(this.fifo);
        this.fifoHead = s.int(this.fifoHead, 7);
        this.fifoCount = s.int(this.fifoCount, 8 - (this.fifoHead & 3));
        this.fifoHigh = s.int(this.fifoHigh, 0xff00);
        if ((this.fifoHigh & 255) || !(this.system.getUint16(0) & REN)) throw new Error("Invalid 32X port state");
        // Length is aligned only on the producer's initial write. Partial banks decrement by one.
        for (let reg = 0; reg < LENGTH; reg += 2) {
            const allowed = REGISTER_MASKS[reg >>> 1] | (reg === 0 ? REN : 0);
            if (this.system.getUint16(reg) & ~allowed) throw new Error("Invalid 32X system register");
        }
        this.board?.syncState?.(s);
        const clock = Math.floor(this.tick * 3 / 7);
        this.processors.syncState(s, clock);
        this.video.syncState(s, this.tick);
        // A register write from an SH-2 can use its instruction boundary beyond the host tick.
        const { master, slave } = this.processors;
        this.pwm.syncState(s, clock, Math.max(clock, master.next, slave.next));
    }

    get enabled() { return !!(this.system.getUint16(0) & ADEN); }
    get released() { return (this.system.getUint16(0) & (ADEN | RES)) === (ADEN | RES); }
    get hostVideo() { return this.enabled && !(this.system.getUint16(0) & FM); }
    get bank() { return this.system.getUint16(4); }
    get rv() { return !!(this.system.getUint16(6) & 1); }

    private get fifoFull() { return this.fifoCount + (this.fifoHead & 3) === this.fifo.length; }

    get dreq0() { return this.fifoCount >= 4 || (this.fifoHead & 3) !== 0; }

    get shDreqControl() {
        return this.system.getUint16(DREQ) | (this.fifoFull ? 0x8000 : 0) | (this.dreq0 ? 0 : 0x4000);
    }

    readFifo() {
        if (!this.dreq0) return 0;
        const value = this.fifo[this.fifoHead];
        this.fifoHead = (this.fifoHead + 1) & 7;
        this.fifoCount--;
        return value;
    }

    private writeFifo(value: number) {
        const control = this.system.getUint16(DREQ);
        if (!(control & CPU_WRITE) || this.fifoFull) return;
        this.fifo[(this.fifoHead + this.fifoCount) & 7] = value;
        this.fifoCount++;
        // The 68000 counts accepted words. A zero initial length means 65536 words.
        const remaining = (this.system.getUint16(LENGTH) - 1) & 0xffff;
        this.system.setUint16(LENGTH, remaining);
        if (!remaining) this.system.setUint16(DREQ, control & ~CPU_WRITE);
    }

    private offset(address: number): number | undefined {
        if (address < 0x400000 && (!this.enabled || this.rv)) return address;
        if (!this.enabled || address < 0x880000 || address >= 0xa00000) return undefined;
        if (address < 0x900000) return address - 0x880000;
        return (this.bank << 20) | (address & 0xfffff);
    }

    sync(tick: number) {
        if (tick <= this.tick) return;
        const video = this.video;
        const running = this.released;
        while (video.nextEvent <= tick) {
            if (running) this.processors.sync(video.nextEvent);
            const irq = video.advance();
            if (irq && running) {
                this.processors.master.signal(irq);
                this.processors.slave.signal(irq);
            }
        }
        if (running) this.processors.sync(tick);
        else while (this.pwm.next <= Math.floor(tick * 3 / 7)) this.pwm.advance();
        video.updateFill(tick);
        this.tick = tick;
    }

    composeLine(pixels: Uint8Array, row: number, width: VideoWidth, opaque: Uint8Array, tick: number) {
        this.sync(tick);
        this.video.scanline.compose(pixels, row, width, opaque);
    }

    command(slave: boolean) { return !!(this.system.getUint16(2) & (slave ? 2 : 1)); }

    clearCommand(slave: boolean) {
        this.system.setUint16(2, this.system.getUint16(2) & ~(slave ? 2 : 1));
        (slave ? this.processors.slave : this.processors.master).commandChanged();
    }

    setVideoOwner(sh: boolean) {
        this.system.setUint16(0, (this.system.getUint16(0) & ~FM) | (sh ? FM : 0));
    }

    ioWordReady(address: number, tick: number) {
        return this.hostVideo ? this.video.paletteReady(address, tick) : tick;
    }

    peek(address: number, width: Width) {
        return this.mapped(address, width, this.tick);
    }

    private mapped(address: number, width: Width, tick: number): number | undefined {
        if (address >= 0xa130f0 && address < 0xa13100) {
            const value = this.bankControl[(address - 0xa130f0) >>> 1];
            return width === 16 ? 0xff00 | value : address & 1 ? value : 255;
        }
        if (address >= 0xa130ec && address < 0xa130f0) {
            // Adapter identification, "MARS" in big-endian order.
            const shift = (0xa130f0 - address) * 8 - width;
            return (0x4d415253 >>> shift) & (width === 8 ? 0xff : 0xffff);
        }
        if (address >= SYSTEM && address < SYSTEM + this.system.byteLength) {
            const value = read(this.system, address - SYSTEM, width);
            if (address === SYSTEM + DREQ + (width === 8 ? 1 : 0) && this.fifoFull) return value | 0x80;
            return value;
        }
        if ((address & ~1) === SYSTEM + FIFO) return 0; // Write-only from the host.
        if (address >= COMM && address < COMM + 16) return read(this.communication, address - COMM, width);
        if (address >= 0xa15130 && address < 0xa1513a) return this.pwm.read(address - 0xa15130, width);
        if (this.enabled && videoAddress(address)) {
            if (this.hostVideo) return this.video.read(address, width, tick);
            return width === 8 ? 0xff : 0xffff;
        }
        if (this.enabled && address < 256) return read(this.vectors, address, width);
        // With RV clear, data reads below the shifted ROM window see an undriven bus.
        if (this.enabled && !this.rv && address < 0x400000) return width === 8 ? 0xff : 0xffff;
        const offset = this.offset(address);
        if (offset === undefined) return undefined;
        if (this.board?.readsMemory(offset)) {
            const high = this.board.read(offset);
            return width === 8 ? high : (high << 8) | this.board.read(offset + 1);
        }
        return offset < this.rom.byteLength ? read(this.rom, offset, width) : width === 8 ? 0xff : 0xffff;
    }

    read(address: number, width: Width, master: ReadMaster, tick: number, kind: ReadKind) {
        this.sync(tick);
        const value = this.mapped(address, width, this.tick);
        if (value !== undefined && master === "m68k" && kind === "read" && address >= COMM && address < COMM + 16) {
            this.onCommunicationRead?.(address, value, width);
        }
        return value;
    }

    write(address: number, width: Width, value: number, master: WriteMaster, tick: number): boolean {
        this.sync(tick);
        if (address >= 0xa130f0 && address < 0xa13100) {
            if (width === 16 || address & 1) {
                this.bankControl[(address - 0xa130f0) >>> 1] = value;
                this.board?.write(address, value, width === 16);
            }
            return true;
        }
        if (address >= SYSTEM && address < SYSTEM + this.system.byteLength) {
            const offset = address - SYSTEM;
            const reg = offset & ~1;
            const previous = this.system.getUint16(reg);
            const running = this.released;
            write(this.system, offset, width, value);
            const next = this.system.getUint16(reg);
            // REN is read-only. Once selected, keep the adapter mapped until power-off.
            const fixed = reg === 0 ? REN | (previous & ADEN) : 0;
            this.system.setUint16(reg, fixed | (next & REGISTER_MASKS[reg / 2]));
            if (reg === 2) {
                if ((previous ^ next) & 1) this.processors.master.commandChanged();
                if ((previous ^ next) & 2) this.processors.slave.commandChanged();
            }
            // An explicit stop discards partial data. Automatic completion leaves it for the SH-2.
            if (reg === DREQ && (width === 16 || offset & 1) && !(next & CPU_WRITE)) {
                this.fifoHead = this.fifoCount = this.fifoHigh = 0;
            }
            if (!running && this.released) this.processors.release(this.tick);
            return true;
        }
        if ((address & ~1) === SYSTEM + FIFO) {
            if (width === 8 && !(address & 1)) this.fifoHigh = value << 8;
            else {
                this.writeFifo(width === 16 ? value : this.fifoHigh | (value & 255));
                this.fifoHigh = 0;
            }
            return true;
        }
        if (address >= COMM && address < COMM + 16) {
            write(this.communication, address - COMM, width, value);
            this.onCommunicationWrite?.(master, address - COMM, width / 8);
            return true;
        }
        if (address >= 0xa15130 && address < 0xa1513a) {
            this.pwm.write(address - 0xa15130, width, value, Math.floor(this.tick * 3 / 7), false);
            return true;
        }
        if (this.enabled && videoAddress(address)) {
            if (this.hostVideo) this.video.write(address, width, value, this.tick);
            return true;
        }
        if (this.enabled && address >= 0x70 && address < 0x74) {
            write(this.vectors, address, width, value);
            return true;
        }
        const offset = this.offset(address);
        if (offset !== undefined && this.board?.write(offset, value, width === 16)) return true;
        return master !== "host" && (offset !== undefined || (this.enabled && address < 256));
    }
}
