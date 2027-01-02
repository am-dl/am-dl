const abortError = () => new DOMException('Cancelled', 'AbortError');
export class MusicVideoProcessor {
    constructor(fetchAsset = fetch, createWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })) {
        this.fetchAsset = (...args) => fetchAsset(...args); this.createWorker = createWorker; this.active = null; this.retained = null;
    }
    async cleanup(directory) {
        if (!directory || !/^mv-[a-f0-9-]+$/.test(directory)) return;
        for (let attempt = 0; attempt < 3; attempt++) {
            try { const root = await navigator.storage.getDirectory(); await root.removeEntry(directory, { recursive: true }); return; }
            catch (error) {
                if (error.name === 'NotFoundError') return;
                // a stopped worker lets go of its files a bit late.
                // retry, or we leave gigabytes behind
                if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 100));
            }
        }
    }
    async run(payload, { signal, onProgress, onRequestStatus } = {}) {
        if (signal?.aborted) throw abortError();
        if (this.active) throw new Error('A video is already processing.');
        if (!navigator.storage?.getDirectory || !globalThis.isSecureContext) throw new Error('This browser cannot save large videos. Try a current browser with available storage.');
        const execute = async () => {
            const directory = 'mv-' + crypto.randomUUID();
            this.active = directory;
            let worker;
            try {
                // the browser may still be saving a finished video, so it stays for now.
                // it's gone after 24 h and counts against the quota until then
                const root = await navigator.storage.getDirectory();
                for await (const entry of root.values()) {
                    if (entry.kind !== 'directory' || !/^mv-[a-f0-9-]+$/.test(entry.name)) continue;
                    try {
                        const marker = await (await entry.getFileHandle('created')).getFile();
                        if (Date.now() - marker.lastModified > 24 * 60 * 60 * 1000) await this.cleanup(entry.name);
                    } catch {}
                }
                const moduleUrl = new URL('/helper/mp4decrypt.js', location.origin).href;
                const [js, wasm] = await Promise.all([this.fetchAsset(moduleUrl, { signal }),
                    this.fetchAsset('/helper/mp4decrypt.wasm', { signal })]);
                if (!js.ok || !wasm.ok) throw new Error('Unable to load video processing. Please try again.');
                const [moduleText, wasmBinary] = await Promise.all([js.text(), wasm.arrayBuffer()]);
                if (signal?.aborted) throw abortError();
                worker = this.createWorker();
                const result = await new Promise((resolve, reject) => {
                    const cancel = () => { worker.terminate(); reject(abortError()); };
                    const finish = callback => value => { signal?.removeEventListener('abort', cancel); callback(value); };
                    signal?.addEventListener('abort', cancel, { once: true });
                    worker.onmessage = ({ data }) => {
                        if (data.id !== 1) return;
                        if (data.type === 'request-status') {
                            if (['Audio transfer', 'Video transfer'].includes(data.label) &&
                                (data.status === 'No response' || Number.isInteger(data.status) && data.status >= 100 && data.status <= 599))
                                onRequestStatus?.(data.label, data.status);
                        } else if (data.type === 'progress') onProgress?.({ stage: data.stage, percent: data.percent,
                            downloadedBytes: data.downloadedBytes, totalBytes: data.totalBytes });
                        else if (data.type === 'result') finish(resolve)(data);
                        else if (data.type === 'error') finish(reject)(new Error(data.message));
                    };
                    worker.onerror = event => { event.preventDefault?.(); finish(reject)(new Error('Unable to process this video. Please try again.')); };
                    worker.onmessageerror = () => finish(reject)(new Error('Unable to process this video. Please try again.'));
                    try { worker.postMessage({ id: 1, payload: { ...payload, directory, moduleUrl, moduleText, wasmBinary } }, [wasmBinary]); }
                    catch { finish(reject)(new Error('Unable to start video processing. Please try again.')); }
                });
                this.retained = directory;
                return result;
            } finally {
                worker?.terminate();
                if (this.retained !== directory) await this.cleanup(directory);
                this.active = null;
            }
        };
        // one video at a time across all tabs. they'd fight over storage and memory
        if (navigator.locks) return navigator.locks.request('mv-processing', { ifAvailable: true }, lock => {
            if (!lock) throw new Error('A video is processing in another tab. Please wait.');
            return execute();
        });
        return execute();
    }
}
