import { readAudioBoxes, restoreAudioBoxes } from 'mp4processor';
import { readAtmosTiming, restoreAtmosTiming } from './timing.js';

// copies only the small boxes, so the whole download isn't kept in memory
export function readAtmosPreservation(primaryBuffer, fallbackBuffer = null) {
    for (const buffer of [primaryBuffer, fallbackBuffer]) {
        if (!buffer) continue;
        let boxes;
        try { boxes = readAudioBoxes(buffer); }
        catch {}
        const timing = readAtmosTiming(buffer);
        // the timing is worth keeping even without the ec-3 boxes. their lists are
        // empty then
        if (timing) return { ...(boxes?.format === 'ec-3' ? boxes : { format: 'ec-3', sampleEntry: [], trakUdta: [] }), timing };
        if (boxes?.format === 'ec-3') return boxes;
    }
    return null;
}

// needed with tagging off too. fragmented files still have their boxes
export function restoreAtmosPreservation(buffer, preservation) {
    if (preservation?.format !== 'ec-3') return buffer;
    let restored = buffer;
    try {
        const result = restoreAudioBoxes(buffer, preservation);
        restored = result.byteOffset === 0 && result.byteLength === result.buffer.byteLength
            ? result.buffer
            : result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
    } catch {}
    // throws on a mismatch, so a wrong edit list isn't saved
    return restoreAtmosTiming(restored, preservation.timing);
}
