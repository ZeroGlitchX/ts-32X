/** 32X video registers, beam events, double-buffered DRAM, palette and timed page fills. */
import type { State } from "../state.js";
import type { Timing } from "../region.js";
import { LINE_TICKS } from "../videoTiming.js";
import { MarsScanline } from "./scanline.js";

const REGISTERS = 0xa15180, BUFFER = 0x840000;
export const PALETTE = 0xa15200;
const MASKS = [0xc3, 1, 0xff, 0xffff, 0xffff, 1];
// Horizontal blank starts the 32X line. Sega figures 3.15–3.17 use master clocks.
const DISPLAY = 860, PALETTE_OPEN = 24, LATCH = 668, REFRESH = Math.ceil(40 * 7 / 3);
export const H_INT = 4, V_INT = 8;

export function videoAddress(address: number): boolean {
    return (address >= BUFFER && address < 0x880000) ||
        (address >= REGISTERS && address < REGISTERS + 12) ||
        (address >= PALETTE && address < PALETTE + 512);
}

interface Fill {
    buffer: Uint16Array<ArrayBuffer>;
    start: number;
    count: number;
    word: number;
    tick: number;
    done: number;
}

export class MarsVideoMemory {
    private readonly regs = new Uint16Array(6);
    readonly palette = new Uint16Array(256);
    readonly buffers = [new Uint16Array(65536), new Uint16Array(65536)];
    readonly scanline = new MarsScanline();
    private fill?: Fill;
    private requested = 0;
    private hCounter = 0;
    hReload = 0;
    hDuringBlank = false;
    nextEvent = LATCH;

    constructor(private readonly timing: Timing) {}

    syncState(s: State, tick: number) {
        s.block(this.regs);
        if (this.regs.some((value, i) => value & ~MASKS[i])) throw new Error("Invalid 32X video register");
        s.block(this.palette);
        for (const buffer of this.buffers) s.block(buffer);
        this.scanline.syncState(s);
        this.requested = s.int(this.requested, 1);
        this.hCounter = s.int(this.hCounter, 255);
        this.hReload = s.int(this.hReload, 255);
        this.hDuringBlank = s.flag(this.hDuringBlank);
        // Both possible deadlines follow from the current beam phase.
        const phase = tick % LINE_TICKS;
        const expected = tick - phase + (phase < LATCH ? LATCH : LINE_TICKS);
        this.nextEvent = s.int(this.nextEvent);
        if (this.nextEvent !== expected) throw new Error("Invalid 32X scanline deadline");
        const fill = this.fill;
        if (s.flag(!!fill)) {
            const bank = s.int(fill ? this.buffers.indexOf(fill.buffer) : 0, 1);
            const start = s.int(fill?.start ?? 0, 65535);
            const count = s.int(fill?.count ?? 0, 256);
            const word = s.int(fill?.word ?? 0, 65535);
            const begin = s.int(fill?.tick ?? 0, tick);
            const done = s.int(fill?.done ?? 0, count - 1);
            if (done !== Math.max(0, Math.floor((tick - begin) * 3 / 7) - 3)) {
                throw new Error("Invalid 32X fill progress");
            }
            if (s.loading) this.fill = { buffer: this.buffers[bank], start, count, word, tick: begin, done };
        }
    }

    get displayed() { return this.regs[5]; }
    get mode() { return this.regs[0] & 3; }
    get height() { return this.regs[0] & 0x40 ? 240 : 224; }
    private get drawing() { return this.buffers[this.displayed ^ 1]; }

    private line(tick: number) { return Math.floor(tick / LINE_TICKS) % this.timing.lines; }
    private paletteOpen(tick: number) {
        const phase = tick % LINE_TICKS;
        return this.mode === 0 || this.mode === 2 || this.line(tick) >= this.height ||
            (phase >= PALETTE_OPEN && phase < DISPLAY);
    }

    /** A palette word cycle waits for PEN (Sega hardware manual, p. 42). */
    paletteReady(address: number, tick: number): number {
        if (address < PALETTE || address >= PALETTE + 512 || this.paletteOpen(tick)) return tick;
        const phase = tick % LINE_TICKS;
        if (phase < PALETTE_OPEN) return tick - phase + PALETTE_OPEN;
        const next = tick - phase + LINE_TICKS;
        return this.line(next) >= this.height ? next : next + PALETTE_OPEN;
    }

    /** Called between processor slices. Latch before the host renders this line. */
    advance(): number {
        const tick = this.nextEvent, line = this.line(tick);
        this.updateFill(tick);
        if (tick % LINE_TICKS === LATCH) {
            this.nextEvent += LINE_TICKS - LATCH;
            this.scanline.latch(line, line < this.height ? this.regs[0] : 0, this.regs[1],
                this.buffers[this.displayed], this.palette);
            return 0;
        }
        this.nextEvent += LATCH;
        let irq = 0;
        if (line === this.height) {
            this.regs[5] = this.requested;
            irq |= V_INT;
        }
        if (line >= this.height && !this.hDuringBlank) this.hCounter = this.hReload;
        else if (this.hCounter-- === 0) {
            this.hCounter = this.hReload;
            irq |= H_INT;
        }
        return irq;
    }

    /** One word per SH-2 clock after setup. A fill wraps inside its original 256-word page. */
    updateFill(tick: number) {
        const f = this.fill;
        if (!f) return;
        const until = Math.min(f.count, Math.floor((tick - f.tick) * 3 / 7) - 3);
        const page = f.start & 0xff00;
        while (f.done < until) f.buffer[page | ((f.start + f.done++) & 255)] = f.word;
        if (f.done === f.count) this.fill = undefined;
    }

    read(address: number, width: 8 | 16, tick: number): number {
        let value;
        if (address < REGISTERS) value = this.drawing[(address >>> 1) & 0xffff];
        else if (address >= PALETTE) {
            if (width === 8) return 0xff;
            if (!this.paletteOpen(tick)) return 0xffff;
            value = this.palette[(address - PALETTE) >>> 1];
        } else {
            const reg = (address - REGISTERS) >>> 1;
            value = this.regs[reg];
            if (reg === 0 && this.timing.standard === "NTSC") value |= 0x8000;
            if (reg === 5) {
                const phase = tick % LINE_TICKS;
                if (this.line(tick) >= this.height) value |= 0x8000;
                if (phase < DISPLAY) value |= 0x4000;
                if (this.paletteOpen(tick)) value |= 0x2000;
                if (this.fill || phase < REFRESH) value |= 2;
            }
        }
        return width === 16 ? value : (address & 1 ? value & 255 : value >>> 8);
    }

    write(address: number, width: 8 | 16, value: number, tick: number) {
        if (address >= PALETTE) {
            if (width === 16 && this.paletteOpen(tick)) this.palette[(address - PALETTE) >>> 1] = value;
            return;
        }
        const isBuffer = address < REGISTERS;
        const target = isBuffer ? this.drawing : this.regs;
        const i = isBuffer ? (address >>> 1) & 0xffff : (address - REGISTERS) >>> 1;
        if (width === 8) {
            // Byte writes and the overwrite alias preserve transparent bytes.
            if (isBuffer && !value) return;
            if (!isBuffer && (i === 3 || i === 4 || !(address & 1))) return;
            value = address & 1 ? (target[i] & 0xff00) | (value & 255) : (target[i] & 255) | (value << 8);
        } else if (isBuffer && address >= 0x860000) {
            if (!(value & 255)) value |= target[i] & 255;
            if (!(value & 0xff00)) value |= target[i] & 0xff00;
        }
        if (isBuffer) {
            target[i] = value;
            return;
        }
        if (i === 5) {
            this.requested = value & 1;
            if (this.mode === 0 || this.line(tick) >= this.height) this.regs[5] = this.requested;
            return;
        }
        if (i === 0) {
            if (this.timing.standard === "NTSC") value &= ~0x40;
            if (!(value & 3)) this.regs[5] = this.requested;
        }
        this.regs[i] = value & MASKS[i];
        if (i === 4) {
            // Overlapping fill triggers are approximated by completing the earlier page first.
            this.updateFill(Infinity);
            const start = this.regs[3], count = this.regs[2] + 1;
            this.fill = { buffer: this.drawing, start, count, word: value, tick, done: 0 };
            this.regs[3] = (start & 0xff00) | ((start + count) & 255);
        }
    }
}
