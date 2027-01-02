// callMain() leaks its argument stack and mp4decrypt.wasm only has 64 KiB.
// one instance dies after ~445 calls. a new one takes ~2 ms
const MAX_CALLS = 64;

export async function createDecryptor(createModule) {
    let module = await createModule();
    let calls = 0;
    return async (input, key, canOwn) => {
        if (calls >= MAX_CALLS) {
            module = await createModule();
            calls = 0;
        }
        calls++;
        return decryptBuffer(module, input, key, canOwn);
    };
}

const MAX_UNKNOWN_BOX = 4096;
const KNOWN_BOXES = new Set(['ftyp', 'moov', 'moof', 'mdat', 'sidx', 'mfra', 'meta', 'uuid']);

// mp4decrypt also dies on unknown top-level boxes over 4096 bytes (a big emsg).
// cut them into small free boxes. removing them would move the media and break
// chunk offsets
export function oversizedBoxPatches(size, read) {
    const patches = [];
    for (let at = 0; at + 8 <= size;) {
        const head = read(at, Math.min(16, size - at));
        const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
        const type = String.fromCharCode(...head.subarray(4, 8));
        let length = view.getUint32(0);
        if (length === 1 && head.length === 16) length = Number(view.getBigUint64(8));
        else if (length === 0) length = size - at;
        if (length < 8 || at + length > size) break;
        if (length > MAX_UNKNOWN_BOX && !KNOWN_BOXES.has(type)) {
            for (let left = length, pos = at; left > 0;) {
                let part = Math.min(left, MAX_UNKNOWN_BOX);
                // the last box still needs room for its own 8-byte header
                if (left > part && left - part < 8) part -= 8;
                const header = new Uint8Array([0, 0, 0, 0, 102, 114, 101, 101]);
                new DataView(header.buffer).setUint32(0, part);
                patches.push({ at: pos, header });
                pos += part;
                left -= part;
            }
        }
        at += length;
    }
    return patches;
}

// canOwn: MEMFS keeps the input, no copy. only if nobody else uses the buffer
export function decryptBuffer(module, input, key, canOwn = false) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const encryptedFileName = 'encrypted.m4a';
    const decryptedFileName = 'decrypted.m4a';
    const unlink = name => { try { module.FS.unlink(name); } catch {} };
    unlink(encryptedFileName);
    unlink(decryptedFileName);
    module.capturedStdErr?.();
    try {
        const patches = oversizedBoxPatches(bytes.length, (at, length) => bytes.subarray(at, at + length));
        // not in place: the caller may still read its buffer
        const source = patches.length ? bytes.slice() : bytes;
        for (const { at, header } of patches) source.set(header, at);
        module.FS.writeFile(encryptedFileName, source, { canOwn: canOwn || source !== bytes });
        module.callMain(['--key', '1:' + key, encryptedFileName, decryptedFileName]);
        if (!module.FS.analyzePath(decryptedFileName).exists) {
            throw new Error('Processing failed. ' + (module.capturedStdErr?.() || ''));
        }
        return module.FS.readFile(decryptedFileName).buffer;
    } finally {
        unlink(encryptedFileName);
        unlink(decryptedFileName);
        module.capturedStdErr?.();
    }
}
