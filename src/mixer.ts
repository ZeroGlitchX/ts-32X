/** Resamples FM, PSG and optional 32X PWM output into a bounded stereo queue on the Genesis master clock. */
import type { State } from "./state.js";
import { NTSC, type Timing } from "./region.js";
import { PSG } from "./psg.js";
import { YM2612, FM_TICKS } from "./ym2612.js";

export const MASTER_HZ = NTSC.masterHz;
export const psgPort = (address: number) => (address & 0xe700f8) === 0xc00010;

/** One bounded stereo queue in the host sample domain. Volume is a host concern. */
export class Mixer {
    private fm = new YM2612();
    private readonly psg = new PSG();
    private readonly queue: Float32Array;
    private writeIndex = 0;
    private count = 0;
    private nextFM = FM_TICKS;
    private pwm?: PwmInput;
    private phase = 0;
    private time = 0;
    frames = 0;
    fmWrites = 0;
    psgWrites = 0;
    dacWrites = 0;

    constructor(readonly sampleRate = 48000, private readonly timing: Timing = NTSC) {
        if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 384000) {
            throw new RangeError("Invalid audio sample rate");
        }
        this.queue = new Float32Array(sampleRate * 2);
    }

    resetFM(tick: number): void {
        this.sync(tick);
        this.fm = new YM2612();
        this.nextFM = tick + FM_TICKS;
    }

    writeFM(port: number, value: number, tick: number): void {
        this.sync(tick);
        this.fmWrites++;
        if (this.fm.write(port, value, tick)) this.dacWrites++;
    }

    writePWM(tick: number, left: number, right: number) {
        this.sync(tick);
        this.pwm ??= new PwmInput(this.time, this.sampleRate);
        this.pwm.change(this.time, left, right);
    }

    writePSG(value: number, tick: number): void {
        this.sync(tick);
        this.psg.sample(tick);
        this.psg.write(value);
        this.psgWrites++;
    }

    status(tick?: number): number {
        if (tick !== undefined) this.sync(tick);
        return this.fm.status(this.time);
    }

    private advanceFM(end: number): void {
        while (this.nextFM <= end) {
            this.fm.sample();
            this.nextFM += FM_TICKS;
        }
    }

    sync(tick: number): void {
        if (tick <= this.time) return;
        while (true) {
            const gap = Math.ceil((this.timing.masterHz - this.phase) / this.sampleRate);
            if (this.time + gap > tick) break;
            this.time += gap;
            this.phase += gap * this.sampleRate - this.timing.masterHz;
            this.advanceFM(this.time);
            const mono = this.psg.sample(this.time) * 0.075;
            this.queue[this.writeIndex++] = this.fm.left * 0.11 + mono;
            this.queue[this.writeIndex++] = this.fm.right * 0.11 + mono;
            this.pwm?.mix(this.time, this.queue, this.writeIndex - 2);
            if (this.writeIndex === this.queue.length) this.writeIndex = 0;
            this.count = Math.min(this.queue.length, this.count + 2);
            this.frames++;
        }
        this.phase += (tick - this.time) * this.sampleRate;
        this.time = tick;
        this.advanceFM(tick);
        this.fm.timers(tick);
    }

    /** Oldest first, interleaved L/R. If the host falls behind, retain the latest second. */
    drain(): Float32Array {
        const out = this.pending();
        this.count = 0;
        return out;
    }

    private pending(): Float32Array {
        const out = new Float32Array(this.count);
        const start = this.writeIndex - this.count;
        if (start < 0) out.set(this.queue.subarray(start));
        out.set(this.queue.subarray(Math.max(start, 0), this.writeIndex), Math.max(-start, 0));
        return out;
    }

    syncState(s: State): void {
        this.fm.syncState(s);
        this.psg.syncState(s);
        this.nextFM = s.int(this.nextFM);
        this.phase = s.number(this.phase);
        this.time = s.int(this.time);
        this.frames = s.int(this.frames);
        this.fmWrites = s.int(this.fmWrites);
        this.psgWrites = s.int(this.psgWrites);
        this.dacWrites = s.int(this.dacWrites);
        if (s.kind === "32x" && s.flag(!!this.pwm)) {
            this.pwm ??= new PwmInput(this.time, this.sampleRate);
            this.pwm.syncState(s, this.time);
        }
        // Store only undrained samples. The host playback queue is independent.
        const count = s.int(this.count, this.queue.length);
        if (count & 1) throw new Error("Invalid stereo queue length");
        if (s.loading) {
            this.count = count;
            this.writeIndex = count % this.queue.length;
            s.block(this.queue.subarray(0, count));
        } else s.block(this.pending());
    }
}

/** Integrate the held pulse level over each output sample and remove the DC component. */
class PwmInput {
    private start: number;
    private left = 0;
    private right = 0;
    private areaL = 0;
    private areaR = 0;
    private dcL = 0;
    private dcR = 0;
    private readonly alpha: number;

    constructor(private last: number, rate: number) {
        this.start = last;
        this.alpha = 1 - Math.exp(-2 * Math.PI * 20 / rate);
    }

    syncState(s: State, tick: number) {
        this.last = s.int(this.last, tick);
        this.start = s.int(this.start, this.last);
        this.left = s.number(this.left);
        this.right = s.number(this.right);
        this.areaL = s.number(this.areaL);
        this.areaR = s.number(this.areaR);
        this.dcL = s.number(this.dcL);
        this.dcR = s.number(this.dcR);
        if (Math.max(Math.abs(this.left), Math.abs(this.right), Math.abs(this.dcL), Math.abs(this.dcR)) > 1 ||
            Math.max(Math.abs(this.areaL), Math.abs(this.areaR)) > this.last - this.start + 1e-6) {
            throw new Error("Invalid PWM mixer state");
        }
    }

    private integrate(tick: number) {
        this.areaL += (tick - this.last) * this.left;
        this.areaR += (tick - this.last) * this.right;
        this.last = tick;
    }

    change(tick: number, left: number, right: number) {
        this.integrate(tick);
        this.left = left;
        this.right = right;
    }

    mix(tick: number, queue: Float32Array, i: number) {
        this.integrate(tick);
        const length = tick - this.start;
        const l = this.areaL / length, r = this.areaR / length;
        this.dcL += (l - this.dcL) * this.alpha;
        this.dcR += (r - this.dcR) * this.alpha;
        queue[i] += (l - this.dcL) * 0.35;
        queue[i + 1] += (r - this.dcR) * 0.35;
        this.start = tick;
        this.areaL = this.areaR = 0;
    }
}
