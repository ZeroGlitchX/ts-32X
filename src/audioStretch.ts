/** Stretch slow 32X playback without resampling the mixer or changing the guest clock. */
export class AudioStretch {
    private readonly history: number;
    private readonly window: Float32Array;
    private available = 0;
    private pending = 0;

    constructor(readonly sampleRate: number) {
        // One browser slice is at most 22.1 ms. At the 0.3 speed floor it
        // needs up to 52 ms of extra sound, plus room to find a close match.
        this.history = Math.ceil(sampleRate * 0.068);
        this.window = new Float32Array(2 * (this.history + Math.ceil(sampleRate * 0.025)));
    }

    process(input: Float32Array, speed: number): Float32Array {
        const frames = input.length / 2;
        const start = this.available;
        const data = this.window;
        if (frames + this.history > data.length / 2) {
            // Never repeat a backlog after a discontinuity.
            this.available = this.pending = 0;
            return input;
        }
        data.set(input, 2 * start);
        this.pending = speed === 1 ? Math.min(0, this.pending) : this.pending + frames * (1 / speed - 1);
        let output = input;
        // Accumulate sub-period and fractional corrections across callbacks.
        if (Math.min(start, this.pending) >= this.sampleRate * 0.003 && frames > 1) {
            const fade = Math.min(frames, Math.round(this.sampleRate * 0.006));
            const lag = this.match(Math.min(start, Math.round(this.pending)), fade);
            this.pending -= lag;
            // Crossfade from the ordinary continuation into a delayed copy.
            // Both channels take the same splice and end on the original tail.
            output = data.slice(2 * (start - lag), 2 * (start + frames));
            for (let i = 0; i < fade; i++) {
                const t = i / (fade - 1);
                const weight = t * t * (3 - 2 * t);
                const j = 2 * i;
                output[j] = input[j] + (output[j] - input[j]) * weight;
                output[j + 1] = input[j + 1] + (output[j + 1] - input[j + 1]) * weight;
            }
        }
        this.available = Math.min(this.history, start + frames);
        if (start + frames > this.history) {
            data.copyWithin(0, 2 * (start + frames - this.history), 2 * (start + frames));
        }
        return output;
    }

    private match(target: number, fade: number): number {
        // Even the shortest correction can search a full cycle of a 65 Hz bass note.
        const radius = Math.round(this.sampleRate * 0.014);
        const low = Math.max(Math.round(this.sampleRate * 0.0015), target - radius);
        const high = Math.min(this.available, target + radius);
        const data = this.window, start = this.available * 2;
        const stride = 2 * Math.max(1, Math.round(this.sampleRate / 8000));
        let best = target, score = Infinity;
        for (let lag = low; lag <= high; lag++) {
            let error = 0, energy = 0;
            for (let i = start; i < start + fade * 2; i += stride) {
                const j = i - 2 * lag;
                const l = data[i], r = data[i + 1], a = data[j], b = data[j + 1];
                error += (l - a) ** 2 + (r - b) ** 2;
                energy += l * l + r * r + a * a + b * b;
            }
            // Prefer the requested length when multiple cycles (or silence) fit.
            const cost = error / (energy + 1e-12) + 0.06 * ((lag - target) / radius) ** 2;
            if (cost < score) {
                score = cost;
                best = lag;
            }
        }
        return best;
    }
}
