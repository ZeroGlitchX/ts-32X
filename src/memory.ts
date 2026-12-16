/** Defines the external memory cycles shared by the 68000, Z80 bank window and VDP DMA. */
import type { Width } from "./videoTiming.js";
import type { State } from "./state.js";

export type ReadKind = "vector" | "fetch" | "read";
export type ReadMaster = "m68k" | "z80" | "vdp";
export type WriteMaster = "m68k" | "z80" | "host";

// Include the 32X framebuffer and shifted ROM windows up to the Z80 aperture.
// Each device only claims the ranges it actually decodes.
// Built-in I/O, Z80 RAM, video ports and work RAM stay on the host.
export function externalAddress(address: number): boolean {
    return address < 0xa00000 || (address >= 0xa12000 && address < 0xa20000);
}

/** Addresses are 24-bit byte addresses. A word is one big-endian transaction.
 * Undefined reads and false writes leave the bus cycle unclaimed.
 */
export interface BootMemory {
    // Debugger reads must never advance a device or acknowledge an event.
    peek(address: number, width: 8 | 16): number | undefined;
    read(address: number, width: 8 | 16, master: ReadMaster, tick: number, kind: ReadKind): number | undefined;
    write(address: number, width: 8 | 16, value: number, master: WriteMaster, tick: number): boolean;
    // Earliest completion of a 68000 word transfer in the $A1xxxx I/O window.
    ioWordReady?(address: number, tick: number): number;
    sync?(tick: number): void;
    composeLine?(pixels: Uint8Array, row: number, width: Width, opaque: Uint8Array, tick: number): void;
    delayDMA?(address: number): boolean;
    reset?(): void;
    syncState?(state: State, tick: number): void;
}
