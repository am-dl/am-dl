export function megabytes(bytes) {
    return (bytes / 1024 / 1024).toFixed(2);
}

export function joinBytes(parts) {
    const joined = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        joined.set(part, offset);
        offset += part.length;
    }
    return joined;
}

export async function readBody(response, onBytes) {
    if (!response.body) return response.arrayBuffer();
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) return joinBytes(chunks).buffer;
        chunks.push(value);
        received += value.length;
        onBytes?.(received);
    }
}
