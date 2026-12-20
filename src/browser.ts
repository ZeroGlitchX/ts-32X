/** Paces the emulator and presents video and stereo audio in the browser. */
import { LINE_TICKS } from "./videoTiming.js";
import { AudioStretch } from "./audioStretch.js";
import type { Genesis } from "./genesis.js";
import type { VideoFrame } from "./vdp.js";

export function createBrowserHost(display: HTMLCanvasElement, onFault: (cause: unknown) => void) {
    const graphics = display.getContext("2d", { alpha: false });
    if (!graphics) throw new Error("Video display unavailable");
    let animation: number | undefined;
    let audio: AudioContext | undefined;
    let gain: GainNode | undefined;
    let stretch: AudioStretch | undefined;
    let level = 0, queuedUntil = 0;
    let lastBlock = 0, produced = 0, elapsedAudio = 0, rate = 1;
    const playing = new Set<AudioBufferSourceNode>();

    function unlock() {
        if (!window.AudioContext) return;
        try {
            if (!audio) {
                audio = new AudioContext({ latencyHint: "interactive" });
                gain = audio.createGain();
                gain.connect(audio.destination);
                gain.gain.value = level;
            }
            if (audio.state === "suspended") audio.resume().catch(() => {});
        } catch { /* A device without sound can still display and control the game. */ }
    }

    function flush() {
        for (const source of playing) {
            source.stop();
            source.disconnect();
        }
        playing.clear();
        stretch = undefined;
        queuedUntil = lastBlock = produced = elapsedAudio = 0;
        rate = 1;
    }

    // Estimate guest speed from unstretched sound. Correct queue drift without changing pitch.
    function playbackSpeed(now: number, duration: number) {
        const gap = lastBlock ? now - lastBlock : 0;
        lastBlock = now;
        if (gap <= 0 || gap > 0.12) {
            produced = elapsedAudio = 0;
            return rate;
        }
        produced = produced * 0.92 + duration;
        elapsedAudio = elapsedAudio * 0.92 + gap;
        const speed = produced / elapsedAudio;
        const lead = queuedUntil - now;
        const correction = Math.max(-0.12, (lead - 0.05) * 4);
        const target = speed >= 0.97 && lead >= 0.03 ? 1 : Math.max(0.3, Math.min(1, speed + correction));
        // Smooth callback jitter, but respond quickly to starvation or a return to full speed.
        const weight = lead < 0.025 ? 0.6 : lead > 0.075 ? 0.35 : 0.09;
        rate += (target - rate) * weight;
        if (target === 1 && rate > 0.995) rate = 1;
        return rate;
    }

    function enqueue(samples: Float32Array, sampleRate: number, adapt: boolean) {
        if (!samples.length || audio?.state !== "running" || !gain) return;
        const now = audio.currentTime;
        if (queuedUntil > now + 0.15) flush();
        if (queuedUntil < now + 0.003) {
            queuedUntil = now + (adapt ? 0.065 : 0.045);
            stretch = undefined;
        }
        if (adapt) {
            stretch ??= new AudioStretch(sampleRate);
            samples = stretch.process(samples, playbackSpeed(now, samples.length / (2 * sampleRate)));
        }
        const block = audio.createBuffer(2, samples.length / 2, sampleRate);
        const left = block.getChannelData(0), right = block.getChannelData(1);
        for (let i = 0; i < left.length; i++) {
            left[i] = samples[2 * i];
            right[i] = samples[2 * i + 1];
        }
        const source = audio.createBufferSource();
        source.buffer = block;
        source.connect(gain);
        source.onended = () => playing.delete(source);
        playing.add(source);
        source.start(queuedUntil);
        queuedUntil += block.duration;
    }

    const draw = (frame?: VideoFrame) => {
        if (!frame) return;
        if (display.width !== frame.width) display.width = frame.width;
        if (display.height !== frame.height) display.height = frame.height;
        const { buffer, byteOffset, length } = frame.pixels;
        const pixels = buffer instanceof ArrayBuffer
            ? new Uint8ClampedArray(buffer, byteOffset, length)
            : new Uint8ClampedArray(frame.pixels);
        graphics.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
    };

    function stop() {
        if (animation !== undefined) cancelAnimationFrame(animation);
        animation = undefined;
        flush();
    }

    function play(machine: Genesis) {
        // Bound dual-CPU catch-up to roughly one frame on slower hosts.
        const maxSlice = machine.adapter ?
            1.1 * 1000 * machine.timing.lines * LINE_TICKS / machine.timing.masterHz : 65;
        let lastTick = performance.now();
        function animate(now: number) {
            // Use elapsed time across refresh rates, with bounded recovery after a host stall.
            const elapsed = Math.max(0, Math.min(maxSlice, now - lastTick));
            lastTick = now;
            try {
                const previous = machine.vdp.frame;
                machine.runMilliseconds(elapsed);
                if (machine.vdp.frame !== previous) draw(machine.vdp.frame);
                enqueue(machine.audio.drain(), machine.audio.sampleRate, !!machine.adapter);
                animation = requestAnimationFrame(animate);
            } catch (cause) {
                onFault(cause);
            }
        }
        animation = requestAnimationFrame(animate);
    }

    return {
        unlock, play, stop, draw,
        clear: () => graphics.clearRect(0, 0, display.width, display.height),
        get sampleRate() { return audio?.sampleRate; },
        setVolume(value: number) {
            level = value;
            if (gain) gain.gain.value = level;
        }
    };
}
