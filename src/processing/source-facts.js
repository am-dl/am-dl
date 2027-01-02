import { extractEsdsDecoderConfig, readAudioBoxes } from 'mp4processor';

export function readSourceAudioFacts(primaryBuffer, fallbackBuffer = null) {
    const pick = (read) => {
        for (const buffer of [primaryBuffer, fallbackBuffer]) {
            if (!buffer) continue;
            try {
                const value = read(buffer);
                if (value) return value;
            } catch {}
        }
        return null;
    };
    return {
        esds: pick((buffer) => extractEsdsDecoderConfig(new Uint8Array(buffer))),
        appleBoxes: pick((buffer) => readAudioBoxes(buffer)),
    };
}
