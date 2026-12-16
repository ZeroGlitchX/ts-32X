/** Stereo 32X pulse-width FIFOs, routing, sample clock and SH-2 timer requests. */
import type { State } from "../state.js";
export const PWM_INT = 1;
const FULL = 0x8000, EMPTY = 0x4000;

class PulseQueue {
    private readonly data = new Uint16Array(3);
    private head = 0;
    private count = 0;
    private held?: number;

    syncState(s: State) {
        s.block(this.data);
        if (this.data.some(width => width > 4095)) throw new Error("Invalid PWM pulse");
        this.head = s.int(this.head, 2);
        this.count = s.int(this.count, 3);
        this.held = s.optionalInt(this.held, 4095);
    }

    get status() { return this.count === 3 ? FULL : this.count ? 0 : EMPTY; }

    push(value: number) {
        // An overrun discards the oldest pending pulse. Zero encodes 4095 clocks.
        this.data[(this.head + this.count) % 3] = (value - 1) & 0xfff;
        if (this.count < 3) this.count++;
        else this.head = (this.head + 1) % 3;
    }

    sample(period: number) {
        if (this.count) {
            this.held = this.data[this.head];
            this.head = (this.head + 1) % 3;
            this.count--;
        }
        // Keep a newly enabled channel silent until the first pulse.
        return this.held === undefined ? 0 : 2 * Math.min(this.held, period) / period - 1;
    }
}

function route(mode: number, same: number, opposite: number) {
    return mode === 1 ? same : mode === 2 ? opposite : 0;
}

export class MarsPwm {
    private readonly left = new PulseQueue();
    private readonly right = new PulseQueue();
    private readonly high = new Uint8Array(5);
    private control = 0;
    private cycle = 0;
    private timer = 16;
    private period = 0;
    next = Infinity;
    dreq1 = false;
    output?: (tick: number, left: number, right: number) => void;

    private pulsePeriod() {
        const l = this.control & 3, r = (this.control >>> 2) & 3;
        return l === 1 || l === 2 || r === 1 || r === 2 ? (this.cycle - 1) & 0xfff : 0;
    }

    syncState(s: State, clock: number, latest: number) {
        this.left.syncState(s);
        this.right.syncState(s);
        s.block(this.high);
        this.control = s.int(this.control, 0xf8f);
        this.cycle = s.int(this.cycle, 4095);
        this.timer = s.int(this.timer, this.control >>> 8 || 16);
        this.dreq1 = s.flag(this.dreq1);
        const period = this.pulsePeriod();
        if (s.loading) this.period = period;
        this.next = period ? s.int(this.next, latest + period) : Infinity;
        if (this.control & ~0xf8f || !this.timer || this.next <= clock ||
            (this.dreq1 && !(this.control & 0x80))) throw new Error("Invalid 32X PWM timing");
    }

    read(offset: number, width: 8 | 16) {
        let value: number;
        switch (offset & ~1) {
        case 0: value = this.control; break;
        case 2: value = this.cycle; break;
        case 4: value = this.left.status; break;
        case 6: value = this.right.status; break;
        default:
            // A mono write needs space on both sides.
            value = ((this.left.status | this.right.status) & FULL) |
                (this.left.status & this.right.status & EMPTY);
        }
        return width === 16 ? value : offset & 1 ? value & 255 : value >>> 8;
    }

    write(offset: number, width: 8 | 16, value: number, clock: number, sh: boolean) {
        const reg = offset >>> 1;
        if (width === 8) {
            if (reg >= 2) {
                if (!(offset & 1)) {
                    this.high[reg] = value;
                    return;
                }
                value = (this.high[reg] << 8) | (value & 255);
                this.high[reg] = 0;
            } else {
                const old = reg ? this.cycle : this.control;
                value = offset & 1 ? (old & 0xff00) | (value & 255) : (old & 255) | (value << 8);
            }
        }
        if (reg >= 2) {
            if (reg !== 3) this.left.push(value);
            if (reg !== 2) this.right.push(value);
            return;
        }
        const oldInterval = this.control >>> 8;
        if (reg) this.cycle = value & 0xfff;
        else this.control = sh ? value & 0xf8f : (this.control & 0xf80) | (value & 15);
        if (!(this.control & 0x80)) this.dreq1 = false;
        const period = this.pulsePeriod();
        if (oldInterval !== this.control >>> 8 || !this.period) this.timer = this.control >>> 8 || 16;
        if (period !== this.period) {
            this.period = period;
            this.next = period ? clock + period : Infinity;
            if (!period) {
                this.dreq1 = false;
                this.output?.(Math.ceil(clock * 7 / 3), 0, 0);
            }
        }
    }

    /** All deadlines stay in SH-2 clocks. Convert only the output edge to master ticks. */
    advance() {
        const clock = this.next;
        this.next += this.period;
        const l = this.left.sample(this.period), r = this.right.sample(this.period);
        this.output?.(Math.ceil(clock * 7 / 3), route(this.control & 3, l, r),
            route((this.control >>> 2) & 3, r, l));
        if (--this.timer) return false;
        this.timer = this.control >>> 8 || 16;
        if (this.control & 0x80) this.dreq1 = true;
        return true;
    }
}
