const abortError = () => new DOMException('Processing cancelled', 'AbortError');

export class AudioProcessor {
    constructor(fetchAsset, createWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })) {
        this.fetchAsset = (...args) => fetchAsset(...args);
        this.createWorker = createWorker;
        this.worker = null;
        this.initializing = null;
        this.pending = null;
        this.nextId = 0;
        this.generation = 0;
        this.loadingController = null;
    }

    cancel(error = abortError()) {
        this.generation++;
        const controller = this.loadingController;
        this.loadingController = null;
        const worker = this.worker;
        this.worker = null;
        this.initializing = null;
        const pending = this.pending;
        this.pending = null;
        pending?.cleanup();
        pending?.reject(error);
        controller?.abort();
        worker?.terminate();
    }

    ready(signal) {
        if (signal?.aborted) return Promise.reject(abortError());
        if (!this.initializing) {
            const generation = this.generation;
            const controller = new AbortController();
            this.loadingController = controller;
            this.initializing = this.initialize(controller.signal, generation).catch(error => {
                if (generation === this.generation) this.cancel(error);
                throw error;
            });
        }
        if (!signal) return this.initializing;
        const cancel = () => this.cancel();
        signal.addEventListener('abort', cancel, { once: true });
        return this.initializing.finally(() => signal.removeEventListener('abort', cancel));
    }

    async initialize(signal, generation) {
        const moduleUrl = new URL('/helper/mp4decrypt.js', location.origin).href;
        const jsResponse = await this.fetchAsset(moduleUrl, { signal });
        if (!jsResponse.ok) throw new Error('Failed to fetch processing module: ' + jsResponse.statusText);
        const moduleText = await jsResponse.text();
        const wasmResponse = await this.fetchAsset('/helper/mp4decrypt.wasm', { signal });
        if (!wasmResponse.ok) throw new Error('Failed to fetch WASM module: ' + wasmResponse.statusText);
        const wasmBinary = await wasmResponse.arrayBuffer();
        if (signal.aborted || generation !== this.generation) throw abortError();
        const worker = this.createWorker();
        this.worker = worker;
        worker.onmessage = ({ data }) => {
            if (this.worker !== worker || data.id !== this.pending?.id) return;
            if (data.type === 'progress') {
                this.pending.onProgress?.(data.stage);
                return;
            }
            const pending = this.pending;
            this.pending = null;
            pending.cleanup();
            if (data.type === 'error') {
                const error = new Error(data.message);
                error.name = data.name || 'Error';
                pending.reject(error);
                // the WASM may not work after a crash. throw it away so a retry starts a new one
                if (error.name === 'RuntimeError') this.cancel(error);
            } else {
                pending.resolve(data.result);
            }
        };
        worker.onerror = event => {
            if (this.worker !== worker) return;
            event.preventDefault?.();
            this.cancel(new Error('Audio processing worker failed'));
        };
        worker.onmessageerror = () => {
            if (this.worker === worker) this.cancel(new Error('Invalid audio processing response'));
        };
        await this.request('init', { moduleUrl, moduleText, wasmBinary }, { transfer: [wasmBinary], signal });
        if (generation !== this.generation) throw abortError();
        this.loadingController = null;
    }

    async run(type, payload, options = {}) {
        await this.ready(options.signal);
        if (options.signal?.aborted) throw abortError();
        return this.request(type, payload, options);
    }

    request(type, payload, { transfer = [], signal, onProgress } = {}) {
        if (signal?.aborted) return Promise.reject(abortError());
        if (this.pending) return Promise.reject(new Error('Audio processor is busy'));
        if (!this.worker) return Promise.reject(new Error('Audio processor is not ready'));
        return new Promise((resolve, reject) => {
            const id = ++this.nextId;
            const cancel = () => this.cancel();
            const cleanup = () => signal?.removeEventListener('abort', cancel);
            this.pending = { id, resolve, reject, cleanup, onProgress };
            signal?.addEventListener('abort', cancel, { once: true });
            try {
                this.worker.postMessage({ id, type, payload }, transfer);
            } catch (error) {
                this.pending = null;
                cleanup();
                reject(error);
            }
        });
    }
}
