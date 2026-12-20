/** Big-endian SH-2 interpreter. One instance owns one register file and its instruction boundaries. */
import type { State } from "../state.js";
export type Size = 1 | 2 | 4;
export interface ShBus {
    fetch16?(address: number): number;
    read(address: number, size: Size, fetch?: boolean): number;
    write(address: number, size: Size, value: number): void;
}

const T = 1, S = 2, Q = 0x100, M = 0x200, SR_MASK = 0x3f3;
const byte = (x: number) => x << 24 >> 24;
const word = (x: number) => x << 16 >> 16;
const addressError = Symbol("SH-2 address error");
const sizes = [1, 2, 4] as const;

export class Sh2 {
    readonly r = new Uint32Array(16);
    pc = 0;
    sr = 0xf0;
    pr = 0;
    gbr = 0;
    vbr = 0;
    mach = 0;
    macl = 0;
    cycles = 0;
    instructions = 0;
    sleeping = false;
    private branch?: number;
    private blocked = false;
    private level = 0;
    private vector = 0;
    lastException?: { vector: number; pc: number };

    constructor(readonly bus: ShBus) {}

    syncState(s: State) {
        s.block(this.r);
        this.pc = s.int(this.pc, 0xffffffff);
        this.sr = s.int(this.sr, SR_MASK);
        if (this.sr & ~SR_MASK) throw new Error("Invalid SH-2 status register");
        this.pr = s.int(this.pr, 0xffffffff);
        this.gbr = s.int(this.gbr, 0xffffffff);
        this.vbr = s.int(this.vbr, 0xffffffff);
        this.mach = s.int(this.mach, 0xffffffff);
        this.macl = s.int(this.macl, 0xffffffff);
        this.cycles = s.int(this.cycles);
        this.instructions = s.int(this.instructions);
        this.sleeping = s.flag(this.sleeping);
        this.branch = s.optionalInt(this.branch, 0xffffffff);
        this.blocked = s.flag(this.blocked);
        this.level = s.int(this.level, 16);
        this.vector = s.int(this.vector, 255);
        if (s.flag(!!this.lastException)) {
            const vector = s.int(this.lastException?.vector ?? 0, 255);
            const pc = s.int(this.lastException?.pc ?? 0, 0xffffffff);
            if (s.loading) this.lastException = { vector, pc };
        }
    }

    reset() {
        this.r.fill(0);
        this.sr = 0xf0;
        this.pc = this.bus.read(0, 4);
        this.r[15] = this.bus.read(4, 4);
        this.mach = this.macl = this.pr = this.gbr = this.vbr = 0;
        this.cycles = this.instructions = this.level = 0;
        this.branch = this.lastException = undefined;
        this.sleeping = this.blocked = false;
    }

    setIRQ(level: number, vector: number) {
        this.level = level;
        this.vector = vector;
    }

    get canCountDown() {
        return this.branch === undefined && !this.blocked && !this.sleeping;
    }

    private flag(set: boolean) { this.sr = (this.sr & ~T) | +set; }
    private get t() { return this.sr & T; }

    private load(address: number, size: Size) {
        if (address & (size - 1)) throw addressError;
        const v = this.bus.read(address >>> 0, size);
        return size === 1 ? byte(v) : size === 2 ? word(v) : v;
    }

    private store(address: number, size: Size, value: number) {
        if (address & (size - 1)) throw addressError;
        this.bus.write(address >>> 0, size, value >>> 0);
    }

    private enter(vector: number, pc: number, level = 0) {
        this.lastException = { vector, pc };
        this.sleeping = this.blocked = false;
        this.branch = undefined;
        const sp = this.r[15];
        this.store(sp - 4, 4, this.sr);
        this.store(sp - 8, 4, pc);
        this.r[15] = sp - 8;
        if (level) this.sr = (this.sr & ~0xf0) | (Math.min(level, 15) << 4);
        this.pc = this.load(this.vbr + 4 * vector, 4);
        return 5;
    }

    /** Return core clocks only. External wait states are charged by the adapter. */
    step(): number {
        const pc = this.pc;
        const target = this.branch;
        let cost: number;
        if (target === undefined && !this.blocked && this.level > ((this.sr >>> 4) & 15)) {
            cost = this.enter(this.vector, pc, this.level);
        } else if (this.sleeping) {
            cost = 1;
        } else {
            this.blocked = false;
            this.branch = undefined;
            try {
                if (pc & 1) throw addressError;
                const opcode = this.bus.fetch16 ? this.bus.fetch16(pc) : this.bus.read(pc, 2, true);
                this.pc = target ?? ((pc + 2) >>> 0);
                this.instructions++;
                // Polling loops often pad a read with NOPs. Keep the actual
                // fetch, slot, IRQ and cycle bookkeeping on every instruction.
                cost = opcode === 0x0009 ? 1 : this.execute(opcode, pc, target !== undefined);
            } catch (cause) {
                if (cause !== addressError) throw cause;
                cost = this.enter(9, pc);
            }
        }
        this.cycles += cost;
        return cost;
    }

    private delay(destination: number) {
        this.branch = destination >>> 0;
        return 2;
    }

    private execute(op: number, pc: number, slot: boolean): number {
        const r = this.r, n = (op >>> 8) & 15, m = (op >>> 4) & 15, k = op & 15;
        const a = r[n], b = r[m], imm = op & 255;
        const relative = this.pc + 2;
        const group = op >>> 12;
        // No control transfer is legal in a delay slot, even a conditional one.
        if (slot && (group === 10 || group === 11 || n === 3 && group === 12 ||
            group === 8 && (n & 9) === 9 || group === 4 && (imm === 11 || imm === 43) ||
            group === 0 && (op === 11 || op === 43 || imm === 3 || imm === 35))) {
            return this.enter(6, pc);
        }
        switch (group) {
        case 0:
            switch (k) {
            case 4: case 5: case 6: this.store(a + r[0], sizes[k - 4], b); return 1;
            case 7: this.macl = Math.imul(a, b) >>> 0; return 2;
            case 12: case 13: case 14: r[n] = this.load(b + r[0], sizes[k - 12]); return 1;
            case 15: return this.mac(n, m, 4);
            }
            switch (imm) {
            case 0x02: case 0x12: case 0x22:
                this.blocked = true;
                r[n] = m === 0 ? this.sr : m === 1 ? this.gbr : this.vbr;
                return 1;
            case 0x0a: case 0x1a: case 0x2a:
                this.blocked = true;
                r[n] = m === 0 ? this.mach : m === 1 ? this.macl : this.pr;
                return 1;
            case 0x29: r[n] = this.t; return 1;
            case 0x03: this.pr = relative >>> 0; return this.delay(relative + a);
            case 0x23: return this.delay(relative + a);
            }
            switch (op) {
            case 0x08: this.sr &= ~T; return 1;
            case 0x18: this.sr |= T; return 1;
            case 0x28: this.mach = this.macl = 0; return 1;
            case 0x19: this.sr &= ~(M | Q | T); return 1;
            case 0x0b: return this.delay(this.pr);
            case 0x1b: this.sleeping = true; return 3;
            case 0x2b: {
                const dest = this.load(r[15], 4);
                this.sr = this.load(r[15] + 4, 4) & SR_MASK;
                r[15] += 8;
                this.delay(dest);
                return 4;
            }
            }
            break;
        case 1: this.store(a + 4 * k, 4, b); return 1;
        case 2:
            switch (k) {
            case 0: case 1: case 2: this.store(a, sizes[k], b); return 1;
            case 4: case 5: case 6: {
                const size = sizes[k - 4];
                this.store(a - size, size, b);
                r[n] -= size;
                return 1;
            }
            case 7: // DIV0S
                this.sr = (this.sr & ~(Q | M | T)) | ((a >>> 31) << 8) |
                    ((b >>> 31) << 9) | ((a ^ b) >>> 31);
                return 1;
            case 8: this.flag((a & b) === 0); return 1;
            case 9: r[n] = a & b; return 1;
            case 10: r[n] = a ^ b; return 1;
            case 11: r[n] = a | b; return 1;
            case 12: {
                const diff = a ^ b;
                this.flag(!!((diff - 0x01010101) & ~diff & 0x80808080));
                return 1;
            }
            case 13: r[n] = (b << 16) | (a >>> 16); return 1;
            case 14: this.macl = Math.imul(a & 65535, b & 65535) >>> 0; return 1;
            case 15: this.macl = Math.imul(word(a), word(b)) >>> 0; return 1;
            }
            break;
        case 3:
            switch (k) {
            case 0: this.flag(a === b); return 1;
            case 2: this.flag(a >= b); return 1;
            case 3: this.flag((a | 0) >= (b | 0)); return 1;
            case 4: this.divide(n, a, b); return 1;
            case 5: this.product(a, b, false); return 2;
            case 6: this.flag(a > b); return 1;
            case 7: this.flag((a | 0) > (b | 0)); return 1;
            case 8: r[n] = a - b; return 1;
            case 10: r[n] = a - b - this.t; this.flag(a < b + this.t); return 1;
            case 11: r[n] = a - b; this.flag(((a ^ b) & (r[n] ^ a)) < 0); return 1;
            case 12: r[n] = a + b; return 1;
            case 13: this.product(a, b, true); return 2;
            case 14: r[n] = a + b + this.t; this.flag(a + b + this.t > 0xffffffff); return 1;
            case 15: r[n] = a + b; this.flag((~(a ^ b) & (a ^ r[n])) < 0); return 1;
            }
            break;
        case 4:
            if (k === 15) return this.mac(n, m, 2);
            if (imm === 0x0b || imm === 0x2b) {
                if (imm === 0x0b) this.pr = relative >>> 0;
                return this.delay(a);
            }
            return this.unary(imm, n, pc, slot);
        case 5: r[n] = this.load(b + 4 * k, 4); return 1;
        case 6:
            switch (k) {
            case 0: case 1: case 2: r[n] = this.load(b, sizes[k]); return 1;
            case 3: r[n] = b; return 1;
            case 4: case 5: case 6: {
                const size = sizes[k - 4];
                r[n] = this.load(b, size);
                if (n !== m) r[m] += size;
                return 1;
            }
            case 7: r[n] = ~b; return 1;
            case 8: r[n] = (b & 0xffff0000) | ((b & 255) << 8) | ((b >>> 8) & 255); return 1;
            case 9: r[n] = (b << 16) | (b >>> 16); return 1;
            case 10: r[n] = -b - this.t; this.flag(b + this.t !== 0); return 1;
            case 11: r[n] = -b; return 1;
            case 12: r[n] = b & 255; return 1;
            case 13: r[n] = b & 65535; return 1;
            case 14: r[n] = byte(b); return 1;
            case 15: r[n] = word(b); return 1;
            }
            break;
        case 7: r[n] = a + byte(imm); return 1;
        case 8:
            switch (n) {
            case 0: case 1: this.store(b + k * sizes[n], sizes[n], r[0]); return 1;
            case 4: case 5: r[0] = this.load(b + k * sizes[n - 4], sizes[n - 4]); return 1;
            case 8: this.flag((r[0] | 0) === byte(imm)); return 1;
            case 9: case 11: case 13: case 15:
                if (this.t === ((n >>> 1) & 1)) return 1;
                if (n & 4) return this.delay(relative + 2 * byte(imm));
                this.pc = (relative + 2 * byte(imm)) >>> 0;
                return 3;
            }
            break;
        case 9: r[n] = this.load(relative + 2 * imm, 2); return 1;
        case 10: case 11:
            if (group === 11) this.pr = relative >>> 0;
            return this.delay(relative + (op << 20 >> 19));
        case 12:
            switch (n) {
            case 0: case 1: case 2: this.store(this.gbr + imm * sizes[n], sizes[n], r[0]); return 1;
            case 3: this.enter(imm, this.pc); return 8;
            case 4: case 5: case 6: r[0] = this.load(this.gbr + imm * sizes[n - 4], sizes[n - 4]); return 1;
            case 7: r[0] = (relative & ~3) + 4 * imm; return 1;
            case 8: this.flag(!(r[0] & imm)); return 1;
            case 9: r[0] &= imm; return 1;
            case 10: r[0] ^= imm; return 1;
            case 11: r[0] |= imm; return 1;
            default: {
                const addr = this.gbr + r[0], v = this.load(addr, 1);
                if (n === 12) this.flag(!(v & imm));
                else this.store(addr, 1, n === 13 ? v & imm : n === 14 ? v ^ imm : v | imm);
                return 3;
            }
            }
        case 13: r[n] = this.load((relative & ~3) + 4 * imm, 4); return 1;
        case 14: r[n] = byte(imm); return 1;
        }
        return this.enter(slot ? 6 : 4, pc);
    }

    private unary(op: number, n: number, pc: number, slot: boolean): number {
        const r = this.r, a = r[n];
        switch (op) {
        case 0x00: case 0x20: r[n] = a << 1; this.flag(!!(a >>> 31)); return 1;
        case 0x01: r[n] = a >>> 1; this.flag(!!(a & 1)); return 1;
        case 0x21: r[n] = a >> 1; this.flag(!!(a & 1)); return 1;
        case 0x04: r[n] = (a << 1) | (a >>> 31); this.flag(!!(a >>> 31)); return 1;
        case 0x05: r[n] = (a >>> 1) | (a << 31); this.flag(!!(a & 1)); return 1;
        case 0x24: r[n] = (a << 1) | this.t; this.flag(!!(a >>> 31)); return 1;
        case 0x25: r[n] = (a >>> 1) | (this.t << 31); this.flag(!!(a & 1)); return 1;
        case 0x08: r[n] <<= 2; return 1;
        case 0x09: r[n] >>>= 2; return 1;
        case 0x18: r[n] <<= 8; return 1;
        case 0x19: r[n] >>>= 8; return 1;
        case 0x28: r[n] <<= 16; return 1;
        case 0x29: r[n] >>>= 16; return 1;
        case 0x10: r[n]--; this.flag(r[n] === 0); return 1;
        case 0x11: this.flag((a | 0) >= 0); return 1;
        case 0x15: this.flag((a | 0) > 0); return 1;
        case 0x1b: {
            const value = this.load(a, 1);
            this.store(a, 1, value | 0x80);
            this.flag(value === 0);
            return 4;
        }
        }
        // STS/STC and LDS/LDC defer a pending interrupt for one instruction.
        const reg = op >>> 4, kind = op & 15;
        if (reg <= 2 && (kind === 2 || kind === 3)) {
            const v = kind === 2 ? [this.mach, this.macl, this.pr] : [this.sr, this.gbr, this.vbr];
            this.store(a - 4, 4, v[reg]);
            r[n] -= 4;
            this.blocked = true;
            return kind === 2 ? 1 : 2;
        }
        if (reg <= 2 && (kind === 6 || kind === 7 || kind === 10 || kind === 14)) {
            const v = kind < 8 ? this.load(a, 4) : a;
            if (kind < 8) r[n] += 4;
            if (kind === 6 || kind === 10) {
                if (reg === 0) this.mach = v;
                if (reg === 1) this.macl = v;
                if (reg === 2) this.pr = v;
            } else {
                if (reg === 0) this.sr = v & SR_MASK;
                if (reg === 1) this.gbr = v;
                if (reg === 2) this.vbr = v;
            }
            this.blocked = true;
            return kind === 7 ? 3 : 1;
        }
        return this.enter(slot ? 6 : 4, pc);
    }

    private divide(n: number, a: number, b: number) {
        // DIV1 shifts the previous T into the remainder and emits one quotient bit.
        const m = !!(this.sr & M);
        const add = !!(this.sr & Q) !== m;
        const shifted = ((a << 1) | this.t) >>> 0;
        const result = shifted + (add ? b : -b);
        const carry = result < 0 || result > 0xffffffff;
        const q = !!(a >>> 31) !== (carry !== m);
        this.r[n] = result;
        this.sr = (this.sr & ~(Q | T)) | (q ? Q : 0) | +(q === m);
    }

    /** Keep every carry by splitting at bit 16. Each intermediate fits exactly in a Number. */
    private highProduct(a: number, b: number, signed: boolean) {
        const ah = signed ? a >> 16 : a >>> 16, al = a & 65535;
        const bh = signed ? b >> 16 : b >>> 16, bl = b & 65535;
        const middle = ah * bl + bh * al + (Math.imul(al, bl) >>> 16);
        return ah * bh + Math.floor(middle / 65536);
    }

    private product(a: number, b: number, signed: boolean) {
        this.mach = this.highProduct(a, b, signed) >>> 0;
        this.macl = Math.imul(a, b) >>> 0;
    }

    private mac(n: number, m: number, size: 2 | 4) {
        const x = this.load(this.r[m], size) | 0;
        this.r[m] += size;
        const y = this.load(this.r[n], size) | 0;
        this.r[n] += size;
        const low = Math.imul(x, y);
        if ((this.sr & S) && size === 2) {
            const sum = low + (this.macl | 0);
            this.macl = Math.max(-0x80000000, Math.min(0x7fffffff, sum)) >>> 0;
            return 3;
        }
        const sum = this.macl + (low >>> 0);
        const high = (size === 2 ? low >> 31 : this.highProduct(x, y, true)) +
            (this.mach | 0) + (sum > 0xffffffff ? 1 : 0);
        if ((this.sr & S) && high > 32767) {
            this.mach = 0x7fff;
            this.macl = 0xffffffff;
        } else if ((this.sr & S) && high < -32768) {
            this.mach = 0xffff8000;
            this.macl = 0;
        } else {
            this.mach = high >>> 0;
            this.macl = sum >>> 0;
        }
        return 3;
    }
}
