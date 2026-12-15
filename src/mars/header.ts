/** Decodes the 32X cartridge user header and checks both SH-2 boot descriptors. */
export const SDRAM_SIZE = 256 * 1024;

export interface MarsHeader {
    moduleName: string;
    version: number;
    source: number;
    destination: number;
    length: number;
    masterPC: number;
    slavePC: number;
    masterVBR: number;
    slaveVBR: number;
}

export function readMarsHeader(view: DataView, moduleName: string): MarsHeader {
    if (view.byteLength < 0x3f4) throw new Error("Truncated 32X startup header or initial program");
    const source = view.getUint32(0x3d4);
    const destination = view.getUint32(0x3d8);
    const length = view.getUint32(0x3dc);
    if (!length || ((source | destination | length) & 3)) {
        throw new Error("32X boot copy requires aligned offsets and a nonzero multiple of four bytes");
    }
    if (source + length > view.byteLength) throw new Error("32X boot copy exceeds cartridge ROM");
    if (destination + length > SDRAM_SIZE) throw new Error("32X boot copy exceeds 256 KiB SDRAM");

    function address(offset: number, label: string): number {
        const raw = view.getUint32(offset);
        // Either processor can start in cartridge ROM or SDRAM, including cache-through aliases.
        const base = raw & ~0x20000000;
        const inRom = base >= 0x02000000 && base + 4 <= 0x02000000 + view.byteLength;
        const inRam = base >= 0x06000000 && base + 4 <= 0x06000000 + SDRAM_SIZE;
        if ((base & 3) || !(inRom || inRam)) throw new Error("Invalid 32X " + label);
        return raw;
    }

    return {
        moduleName, version: view.getUint32(0x3d0), source, destination, length,
        masterPC: address(0x3e0, "master entry point"), slavePC: address(0x3e4, "slave entry point"),
        masterVBR: address(0x3e8, "master vector base"), slaveVBR: address(0x3ec, "slave vector base")
    };
}
