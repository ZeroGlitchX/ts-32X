/** Decode the selected 32X line table and mix its BGR555 pixels with Genesis foreground coverage. */
import type { State } from "../state.js";
import type { Width } from "../videoTiming.js";

const expand = Uint8Array.from({ length: 32 }, (_, v) => (v << 3) | (v >>> 2));

export class MarsScanline {
    private readonly colors = new Uint16Array(320);
    private control = 0;

    syncState(s: State) {
        // The palette and drawing bank can change between the latch and composition.
        this.control = s.int(this.control, 0xc3);
        if (this.control & ~0xc3) throw new Error("Invalid 32X scanline mode");
        s.block(this.colors);
    }

    latch(y: number, control: number, shift: number, buffer: Uint16Array, palette: Uint16Array) {
        this.control = control;
        const colors = this.colors;
        let word = buffer[y];
        switch (control & 3) {
        case 1: // Two palette indices per word, most significant byte first.
            for (let x = 0; x < 320; x++) {
                const dot = x + shift;
                const pair = buffer[(word + (dot >>> 1)) & 65535];
                colors[x] = palette[dot & 1 ? pair & 255 : pair >>> 8];
            }
            break;
        case 2:
            for (let x = 0; x < 320; x++) colors[x] = buffer[(word + x) & 65535];
            break;
        case 3: // High byte is the repeat count minus one. Stop at the right edge.
            for (let x = 0; x < 320;) {
                const run = buffer[word++ & 65535];
                const end = Math.min(320, x + (run >>> 8) + 1);
                colors.fill(palette[run & 255], x, end);
                x = end;
            }
            break;
        }
    }

    compose(pixels: Uint8Array, row: number, width: Width, opaque: Uint8Array) {
        const start = row * 320 * 4;
        // Expand H32 in place from the right. The add-on always emits 320 dots.
        if (width === 256) {
            for (let x = 319; x > 0; x--) {
                const src = Math.floor(x * 4 / 5);
                opaque[x] = opaque[src];
                const to = start + x * 4, from = start + src * 4;
                for (let i = 0; i < 4; i++) pixels[to + i] = pixels[from + i];
            }
        }
        if (!(this.control & 3)) return;
        const priority = (this.control & 0x80) << 8;
        for (let x = 0, at = start; x < 320; x++, at += 4) {
            const color = this.colors[x];
            // Bit 15 reverses the screen priority. Palette entry zero is a real color.
            if (opaque[x] && (color & 0x8000) === priority) continue;
            pixels[at] = expand[color & 31];
            pixels[at + 1] = expand[(color >>> 5) & 31];
            pixels[at + 2] = expand[(color >>> 10) & 31];
            pixels[at + 3] = 255;
        }
    }
}
