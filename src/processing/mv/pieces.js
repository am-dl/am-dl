import { text, u32, u64 } from './boxes.js';

const PIECE_BYTES = 4 * 1024 * 1024;

export class PieceDecryptor {
    constructor(decrypt, output, pieceBytes = PIECE_BYTES) {
        this.decrypt = decrypt; this.output = output; this.pieceBytes = pieceBytes;
        this.size = 0; this.next = 0; this.length = 0; this.init = null; this.first = true;
        this.buffer = new Uint8Array(pieceBytes * 2);
    }
    async write(bytes) {
        if (this.length + bytes.length > this.buffer.length) {
            const larger = new Uint8Array(Math.max(this.buffer.length * 2, this.length + bytes.length));
            larger.set(this.buffer.subarray(0, this.length)); this.buffer = larger;
        }
        this.buffer.set(bytes, this.length); this.length += bytes.length; this.size += bytes.length;
        for (let box; (box = this.nextBox());) {
            if (box.type === 'moof' && (!this.init || this.next >= this.pieceBytes)) await this.cut(this.next);
            this.next += box.length;
        }
    }
    nextBox() {
        const left = this.length - this.next;
        if (left < 8) return null;
        const head = this.buffer.subarray(this.next, Math.min(this.length, this.next + 16)), raw = u32(head, 0);
        if (raw === 1 && left < 16) return null;
        const length = raw === 1 ? u64(head, 8) : raw || Infinity;
        if (length < 8) throw new Error('Invalid media box');
        return { type: text(head, 4), length };
    }
    async cut(at) {
        const piece = this.buffer.slice(0, at);
        this.buffer.copyWithin(0, at, this.length); this.length -= at; this.next = 0;
        if (!this.init) { this.init = piece; return; }
        const input = new Uint8Array(this.init.length + piece.length);
        input.set(this.init); input.set(piece, this.init.length);
        const clear = new Uint8Array(await this.decrypt(input));
        this.output.write(this.first ? clear : clear.subarray(firstFragment(clear)));
        this.first = false;
    }
    async finish() {
        if (this.length && !this.init) this.init = new Uint8Array();
        if (this.length) await this.cut(this.length);
        this.buffer = null;
        if (!this.output.size) throw new Error('Unable to decrypt media');
    }
}

function firstFragment(bytes) {
    for (let at = 0; at + 8 <= bytes.length;) {
        if (text(bytes, at + 4) === 'moof') return at;
        const length = u32(bytes, at);
        if (length < 8) break;
        at += length;
    }
    throw new Error('Unable to decrypt media');
}
