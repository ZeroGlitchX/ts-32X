/** Interleave the two SH-2s and translate their local, cache-through and shared bus accesses. */
import type { State } from "../state.js";
import type { MarsAdapter } from "./adapter.js";
import { bootProgram, firmwareView, type MarsFirmware } from "./boot.js";
import { PWM_INT } from "./pwm.js";
import { Sh2, type ShBus, type Size } from "./sh2.js";
import { ShDevices, get, put } from "./shDevices.js";
import { H_INT, V_INT, PALETTE, videoAddress } from "./videoMemory.js";

const ROM = 0x02000000, RAM = 0x06000000, COMM = 0x4020;

export class ShPair {
    readonly master: ShSide;
    readonly slave: ShSide;
    readonly ram: DataView;
    private busyUntil = 0;

    constructor(readonly adapter: MarsAdapter, readonly rom: DataView, firmware?: MarsFirmware) {
        this.ram = new DataView(adapter.sdram.buffer);
        this.master = new ShSide(this, false, firmware?.master);
        this.slave = new ShSide(this, true, firmware?.slave);
    }

    syncState(s: State, clock: number) {
        this.busyUntil = s.int(this.busyUntil);
        this.master.syncState(s);
        this.slave.syncState(s);
        if (this.adapter.released && Math.min(this.master.next, this.slave.next) < clock) {
            throw new Error("SH-2 clock precedes the adapter");
        }
    }

    release(tick: number) {
        const start = Math.floor(tick * 3 / 7);
        this.busyUntil = start;
        this.master.reset(start);
        this.slave.reset(start);
    }

    sync(tick: number) {
        // Use absolute time so sub-instruction sync points never lose fractional clocks.
        const until = Math.floor(tick * 3 / 7), pwm = this.adapter.pwm;
        while (true) {
            const side = this.master.next <= this.slave.next ? this.master : this.slave;
            // A control write in either CPU can move the next sample inside this slice.
            if (pwm.next <= until && pwm.next <= side.next) {
                if (pwm.advance()) {
                    this.master.signal(PWM_INT);
                    this.slave.signal(PWM_INT);
                }
                continue;
            }
            if (side.next >= until) return;
            side.step();
        }
    }

    reserve(ready: number, clocks: number) {
        const start = Math.max(ready, this.busyUntil);
        this.busyUntil = start + clocks;
        return this.busyUntil - ready;
    }
}

class ShSide implements ShBus {
    readonly cpu = new Sh2(this);
    readonly devices = new ShDevices();
    private readonly boot: DataView;
    private readonly adapter: MarsAdapter;
    next = 0;
    waits = 0;
    entry?: number;
    private mask = 0;
    private pending = 0;
    private cost = 0;

    constructor(private readonly pair: ShPair, readonly slave: boolean, firmware?: Uint8Array) {
        this.adapter = pair.adapter;
        this.boot = firmware ? firmwareView(firmware, slave ? 1024 : 2048) : bootProgram(slave);
    }

    syncState(s: State) {
        this.next = s.int(this.next);
        this.waits = s.int(this.waits);
        this.entry = s.optionalInt(this.entry, 0xffffffff);
        this.mask = s.int(this.mask, 15);
        this.pending = s.int(this.pending, 15);
        this.cost = s.int(this.cost);
        this.cpu.syncState(s);
        this.devices.syncState(s);
    }

    reset(start: number) {
        this.next = start;
        this.entry = undefined;
        this.waits = this.pending = this.mask = this.cost = 0;
        this.devices.reset(start, this.slave);
        this.cpu.reset();
    }

    signal(irq: number) {
        this.pending |= irq & this.mask;
    }

    step() {
        this.cost = 0;
        const command = (this.mask & 2) && this.adapter.command(this.slave);
        const level = this.pending & V_INT ? 12 : this.pending & H_INT ? 10 : command ? 8 :
            this.pending & PWM_INT ? 6 : 0;
        if (this.devices.internalIrqs) this.devices.interrupt(this.cpu, level, this.next);
        else this.cpu.setIRQ(level, 64 + (level >>> 1));
        const clocks = this.devices.dmaActive && this.devices.dma(this, this.adapter) ? 1 : this.cpu.step();
        this.waits += this.cost;
        this.next += clocks + this.cost;
    }

    private access(size: Size) {
        // One slot per 16-bit transfer. This models shared bandwidth at instruction boundaries.
        this.cost += this.pair.reserve(this.next + this.cost, size === 4 ? 2 : 1);
    }

    private deviceTime(offset: number) {
        this.cost += this.devices.waitForDivision(offset, this.next + this.cost);
        return this.next + this.cost;
    }

    /** Avoid the general bus decoder on cache RAM and consecutive opcode hits. */
    fetch16(address: number): number {
        if (address >>> 29 === 6) return this.devices.cache.getUint16(address & 4095);
        if (address >= RAM && address < RAM + 0x40000) {
            const hit = this.devices.cachedOpcode(address);
            if (hit >= 0) return hit;
        }
        return this.read(address, 2, true);
    }

    read(address: number, size: Size, fetch = false): number {
        if (address >= 0xfffffe00) return this.devices.read(address & 511, size, this.deviceTime(address & 511));
        if (address >>> 29 === 6) return get(this.devices.cache, address & 4095, size);
        if (address >= 0x40000000) return size === 1 ? 255 : size === 2 ? 65535 : 0xffffffff;
        const a = address & 0x1fffffff;
        if (a < this.boot.byteLength) return get(this.boot, a, size);
        if (fetch && this.entry === undefined) this.entry = address;
        const rom = a >= ROM && a < ROM + 0x400000;
        if (rom || (a >= RAM && a < RAM + this.pair.ram.byteLength)) {
            const data = rom ? this.pair.rom : this.pair.ram;
            const offset = a - (rom ? ROM : RAM);
            if (rom && offset >= 0x200000 && this.adapter.board?.readsMemory(offset) && !this.adapter.rv) {
                this.access(size);
                let value = 0;
                for (let i = 0; i < size; i++) value = (value << 8) | this.adapter.board.read(offset + i);
                return value >>> 0;
            }
            if (offset + size > data.byteLength) return size === 1 ? 255 : size === 2 ? 65535 : 0xffffffff;
            if (address === a && this.devices.enabled && (offset | 15) < data.byteLength) {
                const line = this.devices.lookup(a, true, fetch);
                if (line === undefined) {
                    this.access(size);
                    return get(data, offset, size);
                }
                if (line < 0) {
                    const base = ~line;
                    for (let i = 0; i < 16; i += 4) {
                        this.access(4);
                        this.devices.cache.setUint32(base + i, data.getUint32((offset & ~15) + i));
                    }
                    return get(this.devices.cache, base + (offset & 15), size);
                }
                return get(this.devices.cache, line + (offset & 15), size);
            }
            this.access(size);
            return get(data, offset, size);
        }
        if (a >= COMM && a < COMM + 16) return get(this.adapter.communication, a - COMM, size);
        if (size === 4) return (this.read(address, 2) * 65536 + this.read(address + 2, 2)) >>> 0;
        if ((a & ~1) === 0x4000) {
            const control = (this.adapter.hostVideo ? 0 : 0x8000) | 0x200 |
                (this.adapter.video.hDuringBlank ? 0x80 : 0) | this.mask;
            return size === 2 ? control : (a & 1 ? control & 255 : control >>> 8);
        }
        if ((a & ~1) === 0x4004) return size === 1 && !(a & 1) ? 0 : this.adapter.video.hReload;
        if ((a & ~1) === 0x4006) {
            const control = this.adapter.shDreqControl;
            return size === 2 ? control : (a & 1 ? control & 255 : control >>> 8);
        }
        if (a === 0x4012 && size === 2) {
            this.access(size);
            return this.adapter.readFifo();
        }
        if (a >= 0x4008 && a < 0x4012 || a >= 0x4030 && a < 0x403a) {
            return this.adapter.peek(0xa15100 + a - 0x4000, size === 1 ? 8 : 16) ?? 0;
        }
        const video = this.video(a);
        if (video !== undefined && !this.adapter.hostVideo) {
            const tick = this.videoTick(video, size);
            return this.adapter.video.read(video, size === 1 ? 8 : 16, tick);
        }
        return size === 1 ? 255 : 65535;
    }

    write(address: number, size: Size, value: number) {
        if (address >= 0xfffffe00) return this.devices.write(address & 511, size, value, this.deviceTime(address & 511));
        if (address >>> 29 === 6) return put(this.devices.cache, address & 4095, size, value);
        const a = address & 0x1fffffff;
        if (address >>> 29 === 2) return this.devices.purge(a);
        if (address >= 0x40000000) return;
        if (a >= RAM && a < RAM + this.pair.ram.byteLength) {
            if (address === a && this.devices.enabled) {
                const line = this.devices.lookup(a, false);
                if (line !== undefined) put(this.devices.cache, line + (a & 15), size, value);
            }
            this.access(size);
            return put(this.pair.ram, a - RAM, size, value);
        }
        if (a >= ROM + 0x200000 && a < ROM + 0x400000 && this.adapter.board && !this.adapter.rv) {
            this.access(size);
            const offset = a - ROM;
            if (size === 4) {
                this.adapter.board.write(offset, value >>> 16, true);
                this.adapter.board.write(offset + 2, value & 65535, true);
            } else this.adapter.board.write(offset, value, size === 2);
            return;
        }
        if (a >= COMM && a < COMM + 16) {
            put(this.adapter.communication, a - COMM, size, value);
            this.adapter.onCommunicationWrite?.(this.slave ? "slave" : "master", a - COMM, size);
            return;
        }
        if (size === 4) {
            this.write(address, 2, value >>> 16);
            this.write(address + 2, 2, value & 65535);
            return;
        }
        if ((a & ~1) === 0x4000) {
            if (size === 2 || a & 1) {
                this.mask = value & 15;
                this.adapter.video.hDuringBlank = !!(value & 0x80);
            }
            if (size === 2 || !(a & 1)) this.adapter.setVideoOwner(!!(value & (size === 1 ? 0x80 : 0x8000)));
        }
        if (a === 0x4005 || (a === 0x4004 && size === 2)) this.adapter.video.hReload = value & 255;
        if (a >= 0x4030 && a < 0x403a) {
            this.adapter.pwm.write(a - 0x4030, size === 1 ? 8 : 16, value, this.next, true);
            return;
        }
        if ((a & ~1) === 0x401c) this.pending &= ~PWM_INT;
        if ((a & ~1) === 0x4016) this.pending &= ~V_INT;
        if ((a & ~1) === 0x4018) this.pending &= ~H_INT;
        if ((a & ~1) === 0x401a) this.adapter.clearCommand(this.slave);
        const video = this.video(a);
        if (video !== undefined && !this.adapter.hostVideo) {
            const tick = this.videoTick(video, size);
            this.adapter.video.write(video, size === 1 ? 8 : 16, value, tick);
        }
    }

    private videoTick(address: number, size: Size) {
        this.access(size);
        const tick = Math.floor(this.next * 7 / 3);
        const video = this.adapter.video;
        video.updateFill(tick);
        if (size === 1 || address < PALETTE) return tick;
        // Check each word at its bus slot, including the second half of a longword.
        const slot = Math.floor((this.next + this.cost) * 7 / 3);
        const ready = video.paletteReady(address, slot);
        if (ready > slot) this.cost = Math.ceil(ready * 3 / 7) - this.next;
        return ready;
    }

    private video(a: number) {
        if (a >= 0x04000000 && a < 0x04040000) return 0x840000 + a - 0x04000000;
        if (a < 0x4100 || a >= 0x4400) return undefined;
        const target = a < 0x4200 ? 0xa15180 + a - 0x4100 : 0xa15200 + a - 0x4200;
        return videoAddress(target) ? target : undefined;
    }
}
