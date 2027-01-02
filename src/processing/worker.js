import { createDecryptor } from './decrypt.js';
import { prepareAtmos } from './atmos/prepare.js';
import { tagAudio } from './tag.js';
import { restoreAtmosPreservation } from './atmos/preservation.js';

let decrypt;
let busy = false;

async function initialize({ moduleUrl, moduleText, wasmBinary }) {
    const source = moduleText.replace(/import\.meta\.url/g, JSON.stringify(moduleUrl));
    const blobUrl = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
    try {
        const createModule = (await import(/* @vite-ignore */ blobUrl)).default;
        decrypt = await createDecryptor(async () => {
            let stderr = '';
            const module = await createModule({ wasmBinary, printErr: text => { stderr += text + '\n'; } });
            module.capturedStdErr = () => { const result = stderr; stderr = ''; return result; };
            return module;
        });
    } finally {
        URL.revokeObjectURL(blobUrl);
    }
}

self.onmessage = async ({ data: { id, type, payload } }) => {
    if (busy) {
        self.postMessage({ id, type: 'error', name: 'Error', message: 'Audio processor is busy' });
        return;
    }
    busy = true;
    try {
        let result;
        switch (type) {
            case 'init':
                await initialize(payload);
                result = {};
                break;
            case 'decrypt':
                // the page kept the original. this is our copy, so MEMFS can have it
                result = { buffer: await decrypt(payload.buffer, payload.key, true) };
                break;
            case 'atmos':
                const processing = prepareAtmos(payload.buffer, payload, decrypt,
                    stage => self.postMessage({ id, type: 'progress', stage }));
                payload.buffer = null;
                result = await processing;
                break;
            case 'preserve-atmos':
                result = { buffer: restoreAtmosPreservation(payload.buffer, payload.preservation) };
                break;
            case 'tag':
                result = tagAudio(payload.buffer, payload);
                break;
            default:
                throw new Error('Unknown audio processing operation');
        }
        self.postMessage({ id, type: 'result', result }, result.buffer ? [result.buffer] : []);
    } catch (error) {
        self.postMessage({ id, type: 'error', name: error.name === 'RuntimeError' ? 'RuntimeError' : 'Error', message: 'Audio processing failed. Please try again.' });
    } finally {
        busy = false;
    }
};
