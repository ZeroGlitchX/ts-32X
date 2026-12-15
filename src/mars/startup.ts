/** Observe firmware writes, both cartridge entry fetches and the corresponding 68000 reads. */
import { hex } from "../bus.js";
import type { Genesis } from "../genesis.js";

export interface Handshake {
    pc: number;
    tick: number;
    master: number;
    slave: number;
}

/** Yield between slices so a long BIOS checksum can be cancelled by another selection. */
export function* startupSlices(machine: Genesis): Generator<void, Handshake> {
    const adapter = machine.adapter, header = machine.cartridge.mars;
    if (!adapter || !header) throw new Error("Expected a 32X cartridge");
    const { master, slave } = adapter.processors;
    const deadline = machine.masterTicks + Math.floor(machine.timing.masterHz * 1.5);
    const oldWrite = adapter.onCommunicationWrite, oldRead = adapter.onCommunicationRead;
    let published = 0, received = 0, pc = 0, instruction = 0;
    adapter.onCommunicationWrite = (source, offset, size) => {
        oldWrite?.(source, offset, size);
        if (offset >= 8) return;
        const mask = ((1 << size) - 1) << offset;
        const owner = offset < 4 ? "master" : "slave";
        published = source === owner ? published | mask : published & ~mask;
    };
    adapter.onCommunicationRead = (address, value, width) => {
        oldRead?.(address, value, width);
        const offset = address - 0xa15120;
        if (offset >= 8 || !adapter.released || received === 255) return;
        const mask = ((1 << (width / 8)) - 1) << offset;
        const expected = offset < 4 ? 0x4d5f4f4b : 0x535f4f4b;
        if ((published & mask) === mask && adapter.communication.getUint32(offset & ~3) === expected) {
            received |= mask;
            pc = instruction;
        }
    };
    try {
        while (machine.masterTicks < deadline) {
            const end = Math.min(deadline, machine.masterTicks + 450000);
            while (machine.masterTicks < end) {
                instruction = machine.cpu.pc;
                machine.step();
                if (!adapter.released) {
                    published = received = 0;
                    continue;
                }
                if (master.cpu.lastException || slave.cpu.lastException) {
                    for (const side of [master, slave]) {
                        const fault = side.cpu.lastException;
                        if (fault && [4, 6, 9].includes(fault.vector)) {
                            throw new Error((side.slave ? "Slave" : "Master") + " SH-2 exception " +
                                fault.vector + " at " + hex(fault.pc, 8));
                        }
                    }
                }
                if (received === 255 && master.entry === header.masterPC && slave.entry === header.slavePC) {
                    return { pc, tick: machine.masterTicks, master: master.entry, slave: slave.entry };
                }
            }
            yield;
        }
        throw new Error("32X startup did not reach both SH-2 replies. Last PCs " +
            [machine.cpu.pc, master.cpu.pc, slave.cpu.pc].map(p => hex(p, 8)).join(" / "));
    } finally {
        adapter.onCommunicationRead = oldRead;
        adapter.onCommunicationWrite = oldWrite;
    }
}

export function runToHandshake(machine: Genesis): Handshake {
    const probe = startupSlices(machine);
    for (;;) {
        const result = probe.next();
        if (result.done) return result.value;
    }
}
