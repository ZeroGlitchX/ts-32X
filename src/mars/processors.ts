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
        const until = Math.floor(tick * 3 / 7);
        const { master, slave } = this;
        // Only cached SDRAM (256 KiB) can hit this path. A taken DT/BF takes four clocks.
        if ((slave.cpu.pc >>> 18) === (RAM >>> 18) && until - slave.next >= 4) slave.countDown(master, until);
        if ((master.cpu.pc >>> 18) === (RAM >>> 18) && until - master.next >= 4) master.countDown(slave, until);
        this.interleave(until);
    }

    private interleave(until: number) {
        const { master, slave } = this, pwm = this.adapter.pwm;
        while (true) {
            const side = master.next <= slave.next ? master : slave;
            // A control write in either CPU can move the next sample inside this slice.
            if (pwm.next <= until && pwm.next <= side.next) {
                if (pwm.advance()) {
                    master.signal(PWM_INT);
                    slave.signal(PWM_INT);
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
    private irqDirty = true;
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
        if (s.loading) this.irqDirty = true;
    }

    reset(start: number) {
        this.next = start;
        this.entry = undefined;
        this.waits = this.pending = this.mask = this.cost = 0;
        this.irqDirty = true;
        this.devices.reset(start, this.slave);
        this.cpu.reset();
    }

    signal(irq: number) {
        const request = irq & this.mask;
        if (request) {
            this.pending |= request;
            this.irqDirty = true;
        }
    }

    commandChanged() {
        this.irqDirty = true;
    }

    private acknowledge(irq: number) {
        this.pending &= ~irq;
        this.irqDirty = true;
    }

    /** Run a private, cached [NOP,] DT Rn, BF loop up to the next observable event. */
    countDown(peer: ShSide, until: number) {
        const cpu = this.cpu, d = this.devices, pc = cpu.pc;
        if (pc & 1) return;
        const at = d.fetchOffset(pc);
        if (at < 0) return;
        // A host slice can start at any of the three instructions. Inspect only
        // this line, which need not agree with the backing SDRAM or the other CPU.
        const op = d.cache.getUint16(at);
        let dt = at;
        if (op === 0x0009) dt += 2;
        else if ((op & 0xfffe) === 0x8bfc && !(cpu.sr & 1)) dt -= 2;
        else if ((op & 0xf0ff) !== 0x4010) return;
        if ((dt & 15) === 14 || (dt >>> 4) !== (at >>> 4)) return;
        const dec = d.cache.getUint16(dt), branch = d.cache.getUint16(dt + 2);
        if ((dec & 0xf0ff) !== 0x4010) return;
        const padded = branch === 0x8bfc; // BF -4 targets NOP. BF -3 targets DT.
        if (padded) {
            if (!(dt & 15) || d.cache.getUint16(dt - 2) !== 9) return;
        } else if (branch !== 0x8bfd || at < dt) return;
        if (!cpu.canCountDown || d.internalIrqs || d.dmaActive || this.pending ||
            ((this.mask & 2) && this.adapter.command(this.slave)) || this.adapter.onCommunicationWrite) return;

        // One clock per NOP and DT, three for a taken BF. Leave the exit to the interpreter.
        const n = (dec >>> 8) & 15, length = padded ? 3 : 2, period = length + 2;
        const phase = (at - dt) / 2 + (padded ? 1 : 0);
        // At BF the current iteration has already decremented Rn. A starting
        // value of zero wraps on DT, so it always goes through the interpreter.
        const afterDT = +(at > dt);
        const end = Math.min(until, this.next + (cpu.r[n] - 1 + afterDT) * period - phase);
        if (end <= this.next) return;

        // Only the peer can use the bus here. Recheck PWM after every peer instruction,
        // including a write which shortens the period or enables a stopped channel.
        const pwm = this.adapter.pwm;
        while (peer.next < end && peer.next < pwm.next) peer.step();
        const ticks = Math.min(end, pwm.next) - this.next;
        if (ticks <= 0) return;

        // Count a BF as soon as its first clock is issued. Its two remaining
        // clocks can cross the deadline. Tail is the next instruction's index.
        const loops = Math.floor((phase + ticks + 2) / period);
        const tail = Math.max(0, phase + ticks - loops * period);
        const count = loops * length + tail - phase;
        const clocks = count + loops * 2;
        const decrements = loops + +(tail === length - 1) - afterDT;
        cpu.r[n] -= decrements;
        if (decrements) cpu.sr &= ~1;
        cpu.pc += (tail - phase) * 2;
        cpu.setIRQ(0, 64);
        cpu.cycles += clocks;
        cpu.instructions += count;
        d.repeatFetches(count);
        this.cost = 0;
        this.next += clocks;
    }

    private sampleIRQ() {
        const command = (this.mask & 2) && this.adapter.command(this.slave);
        const level = this.pending & V_INT ? 12 : this.pending & H_INT ? 10 : command ? 8 :
            this.pending & PWM_INT ? 6 : 0;
        // Internal sources can change with the clock. Recheck once after the
        // last one turns off to replace its level and vector, even at level 0.
        this.irqDirty = this.devices.internalIrqs;
        if (this.irqDirty) this.devices.interrupt(this.cpu, level, this.next);
        else this.cpu.setIRQ(level, 64 + (level >>> 1));
    }

    step() {
        this.cost = 0;
        // Reuse the sampled pins only. Sh2.step still tests SR and delay slots.
        if (this.irqDirty || this.devices.internalIrqs) this.sampleIRQ();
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
                this.irqDirty = true;
                this.adapter.video.hDuringBlank = !!(value & 0x80);
            }
            if (size === 2 || !(a & 1)) this.adapter.setVideoOwner(!!(value & (size === 1 ? 0x80 : 0x8000)));
        }
        if (a === 0x4005 || (a === 0x4004 && size === 2)) this.adapter.video.hReload = value & 255;
        if (a >= 0x4030 && a < 0x403a) {
            this.adapter.pwm.write(a - 0x4030, size === 1 ? 8 : 16, value, this.next, true);
            return;
        }
        if ((a & ~1) === 0x401c) this.acknowledge(PWM_INT);
        if ((a & ~1) === 0x4016) this.acknowledge(V_INT);
        if ((a & ~1) === 0x4018) this.acknowledge(H_INT);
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
