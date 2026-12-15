/** Validate optional local firmware and assemble original cartridge reset programs when absent. */
export interface MarsFirmware {
    vectors: Uint8Array;
    master: Uint8Array;
    slave: Uint8Array;
}

export function firmwareView(bytes: Uint8Array, size: number) {
    const label = size === 256 ? "68000" : size === 2048 ? "master SH-2" : "slave SH-2";
    if (bytes.length !== size) throw new Error("Expected a " + size + "-byte " + label + " BIOS");
    const view = new DataView(new Uint8Array(bytes).buffer);
    if (size === 256) {
        if (view.getUint32(4) !== 0x880200) throw new Error("Invalid 68000 BIOS vectors");
    } else {
        const pc = view.getUint32(0), stack = view.getUint32(4);
        if (pc < 8 || pc >= size || (pc & 1) || stack <= 0x06000000 || stack > 0x06040000 || (stack & 3)) {
            throw new Error("Invalid " + label + " BIOS vectors");
        }
    }
    return view;
}

export function bootProgram(slave: boolean): DataView {
    const image = new DataView(new ArrayBuffer(0x400));
    let pc = 0x100, pool = 0x200;
    image.setUint32(0, pc);
    image.setUint32(4, slave ? 0x0603f800 : 0x06040000);

    function emit(...words: number[]) {
        for (const op of words) {
            image.setUint16(pc, op);
            pc += 2;
        }
    }

    function literal(r: number, value: number) {
        // MOV.L @(disp,PC),Rn uses an aligned PC four bytes ahead.
        emit(0xd000 | (r << 8) | ((pool - ((pc + 4) & ~3)) >>> 2));
        image.setUint32(pool, value);
        pool += 4;
    }

    literal(8, 0x220003d4);
    literal(9, 0x20004020);
    if (!slave) {
        emit(0x6186, 0x6286, 0x6386); // MOV.L @R8+,Rn for source, destination and length
        literal(4, 0x22000000);
        emit(0x314c);                 // ADD R4,R1
        literal(4, 0x26000000);
        emit(0x324c, 0x4309);         // ADD R4,R2 / SHLR2 R3
        emit(0x6016, 0x2202, 0x7204, 0x4310, 0x8bfa); // copy a longword, DT / BF
        literal(1, 0x2200018e);
        literal(2, 0x20004028);
        emit(0x6011, 0x2201);         // relay header checksum to the 68000
    } else {
        literal(1, 0x4d5f4f4b);
        emit(0x6092, 0x3010, 0x8bfc); // wait for M_OK after the copy
        emit(0x7904, 0x7810);         // second COMM pair, slave header entry
    }
    emit(0x5580, 0x5682, 0x462e);   // PC -> R5, VBR -> R6, LDC R6,VBR
    literal(0, slave ? 0x535f4f4b : 0x4d5f4f4b); // protocol tokens S_OK / M_OK
    emit(0x2902);                    // MOV.L R0,@R9
    emit(0x452b, 0x0009);             // JMP @R5 / NOP
    return image;
}
