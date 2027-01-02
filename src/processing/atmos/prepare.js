import { remuxFragmentedMp4ToProgressiveM4a } from 'mp4processor';
import { readAtmosPreservation, restoreAtmosPreservation } from './preservation.js';

// prefetch segments use key0, the rest key1. mp4decrypt can't switch keys midway,
// so decrypt both parts and join them. split point: hls-split.js
export async function decryptAtmos(input, hlsMetadata, key0, key1, decrypt) {
    if (!(hlsMetadata.initSize && hlsMetadata.prefetchSize && key0 && key1)) {
        return decrypt(input, key1);
    }
    const bytes = new Uint8Array(input);
    const splitBoundary = hlsMetadata.initSize + hlsMetadata.prefetchSize;
    const part0 = await decrypt(bytes.subarray(0, splitBoundary), key0);
    let part1Input = new Uint8Array(hlsMetadata.initSize + bytes.length - splitBoundary);
    part1Input.set(bytes.subarray(0, hlsMetadata.initSize));
    part1Input.set(bytes.subarray(splitBoundary), hlsMetadata.initSize);
    // the second part got its own init segment. skip it. content starts at the first moof
    const part1 = await decrypt(part1Input, key1);
    part1Input = null;
    const view = new DataView(part1);
    let contentOffset = -1;
    let offset = 0;
    while (offset < view.byteLength - 8) {
        const size = view.getUint32(offset);
        if (size === 0) break;
        const type = String.fromCharCode(view.getUint8(offset + 4), view.getUint8(offset + 5), view.getUint8(offset + 6), view.getUint8(offset + 7));
        if (type === 'moof') { contentOffset = offset; break; }
        offset += size;
    }
    if (contentOffset === -1) throw new Error('Failed to find moof atom in decrypted Atmos stream.');
    const merged = new Uint8Array(part0.byteLength + part1.byteLength - contentOffset);
    merged.set(new Uint8Array(part0));
    merged.set(new Uint8Array(part1, contentOffset), part0.byteLength);
    return merged.buffer;
}

export function remuxAtmos(input, preservation = readAtmosPreservation(input)) {
    const result = remuxFragmentedMp4ToProgressiveM4a(input);
    const buffer = result.byteOffset === 0 && result.byteLength === result.buffer.byteLength
        ? result.buffer
        : result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
    return restoreAtmosPreservation(buffer, preservation);
}

export async function prepareAtmos(input, options, decrypt, progress = () => {}) {
    const decrypted = await decryptAtmos(input, options.hlsMetadata, options.key0, options.key1, decrypt);
    const preservation = readAtmosPreservation(input, decrypted);
    input = null;
    progress('remux');
    try {
        return { buffer: remuxAtmos(decrypted, preservation), remuxFailed: false };
    } catch {
        return { buffer: decrypted, atmosPreservation: preservation, remuxFailed: true };
    }
}
