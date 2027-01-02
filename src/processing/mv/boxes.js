export const text = (bytes, at = 0) => String.fromCharCode(...bytes.subarray(at, at + 4));
export const u16 = (bytes, at) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(at);
export const u32 = (bytes, at) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at);
export const u64 = (bytes, at) => {
    const value = u32(bytes, at) * 4294967296 + u32(bytes, at + 4);
    if (!Number.isSafeInteger(value)) throw new Error('Media offset too large');
    return value;
};
export const put32 = (bytes, at, value) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(at, value);
export function concat(...parts) {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
}
export function box(type, ...parts) {
    const payload = concat(...parts), out = new Uint8Array(8 + payload.length);
    put32(out, 0, out.length);
    out.set(Array.from(type, char => char.charCodeAt(0)), 4);
    out.set(payload, 8);
    return out;
}
export function full(type, version, ...parts) { return box(type, new Uint8Array([version, 0, 0, 0]), ...parts); }
export function children(bytes, start = 8) {
    const result = [];
    for (let at = start; at < bytes.length;) {
        if (at + 8 > bytes.length) throw new Error('Incomplete media box');
        const raw = u32(bytes, at), header = raw === 1 ? 16 : 8;
        const length = raw === 1 ? u64(bytes, at + 8) : raw || bytes.length - at;
        if (length < header || at + length > bytes.length) throw new Error('Invalid media box');
        result.push({ type: text(bytes, at + 4), at, length, header, bytes: bytes.subarray(at, at + length) });
        at += length;
    }
    return result;
}
export function child(bytes, type, start = 8) {
    const found = children(bytes, start).find(item => item.type === type);
    if (!found) throw new Error('Missing media box: ' + type);
    return found.bytes;
}
export function replace(bytes, replacements, omit = []) {
    const kept = [];
    const left = { ...replacements };
    for (const item of children(bytes)) {
        if (omit.includes(item.type)) continue;
        kept.push(Object.hasOwn(left, item.type) ? left[item.type] : item.bytes);
        delete left[item.type];
    }
    return box(text(bytes, 4), ...kept, ...Object.values(left));
}
