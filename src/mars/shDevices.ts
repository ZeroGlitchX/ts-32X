/** Per-processor SH7604 cache, timer, signed division, interrupt priorities and DMA. */
import type { Sh2, ShBus, Size } from "./sh2.js";

export function get(view: DataView, p: number, size: Size): number {
    return size === 4 ? view.getUint32(p) : size === 2 ? view.getUint16(p) : view.getUint8(p);
}

export function put(view: DataView, p: number, size: Size, v: number) {
    if (size === 4) view.setUint32(p, v);
    else if (size === 2) view.setUint16(p, v);
    else view.setUint8(p, v);
}

const rates = [8, 32, 128, 0];
const steps = [0, 1, -1, 0];
const widths = [1, 2, 4, 4] as const;

export class ShDevices {
    readonly cache = new DataView(new ArrayBuffer(4096));
    private readonly tags = new Int32Array(256);
    private readonly used = new Float64Array(256);
    private serial = 0;
    private lastFetch = -1;
    private readonly regs = new DataView(new ArrayBuffer(512));
    private readonly compare = new DataView(new ArrayBuffer(4));
    private last = 0;
    private priority = 0;
    private yieldBus = false;
    private divisionEnd = 0;
    internalIrqs = false;
    dmaActive = false;

    /** Recheck the relevant registers on configuration writes and DMA completion. */
    private updateEnables() {
        const r = this.regs, a = r.getUint32(0x18c), b = r.getUint32(0x19c);
        this.dmaActive = (r.getUint32(0x1b0) & 7) === 1 && ((a & 3) === 1 || (b & 3) === 1);
        this.internalIrqs = !!((r.getUint8(0x10) & 14) || (r.getUint32(0x108) & 2) || ((a | b) & 4));
    }

    reset(start: number, slave = false) {
        this.last = this.divisionEnd = start;
        this.internalIrqs = this.dmaActive = false;
        this.priority = this.serial = 0;
        this.yieldBus = false;
        this.tags.fill(-1);
        this.lastFetch = -1;
        this.used.fill(0);
        new Uint8Array(this.cache.buffer).fill(0);
        new Uint8Array(this.regs.buffer).fill(0);
        this.regs.setUint32(0x1e0, slave ? 0x83f0 : 0x03f0); // BCR1 identifies the bus master.
        this.regs.setUint8(0x10, 1);
        this.regs.setUint8(0x17, 0xe0);
        this.compare.setUint32(0, 0xffffffff);
    }

    get enabled() { return !!(this.regs.getUint8(0x92) & 1); }

    /** Recheck the tag on sequential fetches in case a data access evicted this line. */
    cachedOpcode(address: number) {
        const last = this.lastFetch;
        if (last < 0 || this.tags[last] !== address >>> 4) return -1;
        this.used[last] = ++this.serial;
        return this.cache.getUint16(last * 16 + (address & 15));
    }

    /** Return the byte offset of a hit, a complemented fill address on allocation, or undefined. */
    lookup(a: number, allocate: boolean, fetch = false) {
        const ccr = this.regs.getUint8(0x92);
        const line = a >>> 4;
        const first = (line & 63) + (ccr & 8 ? 128 : 0);
        let victim = first;
        for (let i = first; i < 256; i += 64) {
            if (this.tags[i] === line) {
                if (fetch) this.lastFetch = i;
                this.used[i] = ++this.serial;
                return i * 16;
            }
            if (this.used[i] < this.used[victim]) victim = i;
        }
        if (!allocate || ccr & (fetch ? 2 : 4)) return undefined;
        this.used[victim] = ++this.serial;
        this.tags[victim] = line;
        if (fetch) this.lastFetch = victim;
        return ~(victim * 16);
    }

    purge(a: number) {
        const line = this.lookup(a, false);
        if (line !== undefined) {
            this.tags[line >>> 4] = -1;
            this.used[line >>> 4] = 0;
        }
    }

    private timer(now: number) {
        const r = this.regs, divisor = rates[r.getUint8(0x16) & 3];
        if (!divisor) { this.last = now; return; }
        let ticks = Math.floor((now - this.last) / divisor);
        if (ticks <= 0) return;
        this.last += ticks * divisor;
        const a = this.compare.getUint16(0), b = this.compare.getUint16(2);
        let count = r.getUint16(0x12), flags = r.getUint8(0x11);
        const untilA = ((a - count) & 65535) || 65536;
        const first = flags & 1 ? Math.min(untilA, ticks) : ticks;
        if (first >= untilA) flags |= 8;
        if (first >= (((b - count) & 65535) || 65536)) flags |= 4;
        if (count + first > 65535) flags |= 2;
        count += first;
        if ((flags & 1) && first === untilA) {
            ticks -= first;
            if (ticks >= (b || 65536) && (b || 65536) <= (a || 65536)) flags |= 4;
            count = ticks % (a || 65536);
        }
        r.setUint16(0x12, count);
        r.setUint8(0x11, flags);
    }

    /** The CPU can execute unrelated instructions while DIVU works. */
    waitForDivision(p: number, now: number) {
        return p >= 0x100 && p < 0x120 ? Math.max(0, this.divisionEnd - now) : 0;
    }

    private divide(wide: boolean, now: number) {
        const r = this.regs;
        const divisor = r.getInt32(0x100);
        const low = r.getInt32(wide ? 0x114 : 0x104);
        const high = wide ? r.getInt32(0x110) : low >> 31;
        let quotient = 0, remainder = 0;
        if (divisor !== 0) {
            if (high === low >> 31) {
                quotient = Math.trunc(low / divisor);
                remainder = low % divisor;
            } else {
                // Wide dividends may lose bits as Numbers. Only narrow the final results.
                const n = r.getBigInt64(0x110), d = BigInt(divisor);
                quotient = Number(n / d);
                remainder = Number(n % d);
            }
        }
        const overflow = !divisor || quotient > 0x7fffffff || quotient < -0x80000000;
        this.divisionEnd = now + (overflow ? 6 : 39);
        if (overflow) {
            r.setUint32(0x108, r.getUint32(0x108) | 1);
            quotient = (high < 0) !== (divisor < 0) ? -0x80000000 : 0x7fffffff;
            remainder = 0;
        }
        // DVDNT and DVDNTL share the quotient.
        r.setInt32(0x104, quotient);
        r.setInt32(0x110, remainder);
        r.setInt32(0x114, quotient);
    }

    read(p: number, size: Size, now: number) {
        if ((p & ~7) === 0x118) p -= 8; // DVDNTH/L mirror
        if (p >= 0x10 && p < 0x18) this.timer(now);
        if ((p & ~1) === 0x14 && size !== 4) {
            return get(this.compare, (this.regs.getUint8(0x17) & 16 ? 2 : 0) + (p & 1), size);
        }
        return get(this.regs, p, size);
    }

    write(p: number, size: Size, v: number, now: number) {
        if ((p & ~7) === 0x118) p -= 8; // DVDNTH/L mirror
        if (p >= 0x10 && p < 0x18) this.timer(now);
        if ((p & ~1) === 0x14 && size !== 4) {
            return put(this.compare, (this.regs.getUint8(0x17) & 16 ? 2 : 0) + (p & 1), size, v);
        }
        if ((p & ~3) === 0x1e0) {
            if (size === 4 && v >>> 16 === 0xa55a) {
                const role = this.regs.getUint32(0x1e0) & 0x8000;
                this.regs.setUint32(0x1e0, role | (v & 0x1ff7));
            }
            return;
        }
        if (p === 0x11) v &= this.regs.getUint8(p) | 1;
        if (p === 0x16) this.last = now;
        if (p === 0x92) {
            this.lastFetch = -1;
            if (v & 16) {
                this.tags.fill(-1);
                this.used.fill(0);
            }
            v &= 0xcf;
        }
        if ((p === 0x18c || p === 0x19c) && size === 4) v &= this.regs.getUint32(p) | ~2;
        put(this.regs, p, size, v);
        if (size === 4 && (p === 0x104 || p === 0x114)) this.divide(p === 0x114, now);
        if ((p & ~3) === 0x108) this.regs.setUint32(0x108, this.regs.getUint32(0x108) & 3);
        if ((p & ~3) === 0x10c) this.regs.setUint32(0x10c, this.regs.getUint32(0x10c) & 127);
        if (p === 0x10 || (p & ~3) === 0x108 || (p >= 0x18c && p < 0x1b4)) this.updateEnables();
    }

    interrupt(cpu: Sh2, level: number, now: number) {
        let vector = 64 + (level >>> 1);
        const r = this.regs;
        if (r.getUint8(0x10) & 14) {
            this.timer(now);
            const pending = r.getUint8(0x10) & r.getUint8(0x11) & 14;
            const priority = r.getUint8(0x60) & 15;
            if (pending && priority > level) {
                level = priority;
                vector = r.getUint8(pending & 12 ? 0x67 : 0x68) & 127;
            }
        }
        const ipra = r.getUint8(0xe2), divisionPriority = ipra >>> 4;
        if (divisionPriority > level && now >= this.divisionEnd && r.getUint32(0x108) === 3) {
            level = divisionPriority;
            vector = r.getUint32(0x10c);
        }
        const priority = ipra & 15;
        if (priority > level) {
            for (let i = 0; i < 2; i++) {
                if ((r.getUint32(0x18c + i * 16) & 6) === 6) {
                    level = priority;
                    vector = r.getUint32(0x1a0 + i * 8) & 127;
                    break;
                }
            }
        }
        cpu.setIRQ(level, vector);
    }

    /** A bus grant moves one unit, bypassing both CPUs' caches. */
    dma(bus: ShBus, requests: { readonly dreq0: boolean; readonly pwm: { dreq1: boolean } }): boolean {
        const r = this.regs, control = r.getUint32(0x1b0);
        if ((control & 7) !== 1) return false;
        if (this.yieldBus) { this.yieldBus = false; return false; }
        for (let i = 0; i < 2; i++) {
            const channel = control & 8 ? this.priority ^ i : i;
            const base = 0x180 + channel * 16, mode = r.getUint32(base + 12);
            if ((mode & 3) !== 1) continue;
            const ts = (mode >>> 10) & 3, size = widths[ts];
            let src = r.getUint32(base), dst = r.getUint32(base + 4);
            if (!(mode & 0x200)) {
                if (channel === 0) {
                    if (!requests.dreq0 || size !== 2 || (mode & 0x3008) ||
                        (src & 0x1fffffff) !== 0x4012) continue;
                } else {
                    // DREQ1 moves a mono word or a stereo longword per PWM timer event.
                    const port = dst & 0x1fffffff;
                    if (!requests.pwm.dreq1 || (mode & 0xc008) || port < 0x4034 || port > 0x4038 ||
                        (ts !== 1 && !(ts === 2 && port === 0x4034))) continue;
                    requests.pwm.dreq1 = false;
                }
            }
            let count = (r.getUint32(base + 8) & 0xffffff) || 0x1000000;
            if ((src | dst) & (size - 1)) {
                r.setUint32(0x1b0, control | 4);
                this.updateEnables();
                return true;
            }
            for (let j = 0; j < (ts === 3 ? 4 : 1) && count; j++) {
                const data = bus.read((src & 0x1fffffff) | 0x20000000, size);
                bus.write((dst & 0x1fffffff) | 0x20000000, size, data);
                src += ts === 3 ? 4 : size * steps[(mode >>> 12) & 3];
                dst += size * steps[(mode >>> 14) & 3];
                count--;
            }
            r.setUint32(base, src);
            r.setUint32(base + 4, dst);
            r.setUint32(base + 8, count);
            if (!count) {
                r.setUint32(base + 12, mode | 2);
                this.updateEnables();
            }
            this.priority = channel ^ 1;
            this.yieldBus = !(mode & 16);
            return true;
        }
        return false;
    }
}
