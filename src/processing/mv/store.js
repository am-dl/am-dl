export const STORAGE_FULL = 'Not enough browser storage for this video.';
const MAX_MEMORY = 1024 ** 3;
const readBlob = blob => new Uint8Array(new FileReaderSync().readAsArrayBuffer(blob));

// a full private window can't even create a folder
export async function openFolder(name) {
    const root = await navigator.storage.getDirectory();
    try {
        const directory = await root.getDirectoryHandle(name, { create: true });
        const marker = await directory.getFileHandle('created', { create: true });
        const writer = await marker.createWritable(); await writer.write('1'); await writer.close();
        return directory;
    } catch (error) {
        await root.removeEntry(name, { recursive: true }).catch(() => {});
        if (error.name !== 'QuotaExceededError') throw error;
        return null;
    }
}
export async function openFile(directory, name) {
    if (!directory) return new MediaFile();
    try {
        const fileHandle = await directory.getFileHandle(name, { create: true });
        return new MediaFile(fileHandle, await fileHandle.createSyncAccessHandle());
    } catch (error) {
        if (error.name !== 'QuotaExceededError') throw error;
        return new MediaFile();
    }
}

// a private Chrome window said it had 10 GB and stopped at 870 MB.
// whatever doesn't fit on disk stays in memory
export class MediaFile {
    constructor(fileHandle, handle, maxMemory = MAX_MEMORY) {
        this.fileHandle = fileHandle; this.handle = handle; this.maxMemory = maxMemory;
        this.size = 0; this.saved = 0; this.blobs = [];
    }
    write(bytes) {
        if (!this.blobs.length && this.save(bytes)) { this.size = this.saved; return; }
        if (this.size - this.saved + bytes.length > this.maxMemory) throw new Error(STORAGE_FULL);
        const blob = new Blob([bytes]);
        // a blob over the browser's own limit only fails once it's read
        try { readBlob(blob.slice(-1)); } catch { throw new Error(STORAGE_FULL); }
        this.blobs.push({ at: this.size, blob });
        this.size += bytes.length;
    }
    save(bytes) {
        if (!this.handle) return false;
        try {
            for (let done = 0; done < bytes.length;) {
                const count = this.handle.write(bytes.subarray(done), { at: this.saved + done });
                if (!count) throw new DOMException('Disk full', 'QuotaExceededError');
                done += count;
            }
        } catch (error) {
            if (error.name !== 'QuotaExceededError') throw error;
            this.handle.truncate(this.saved);
            return false;
        }
        this.saved += bytes.length;
        return true;
    }
    check(at, length) {
        if (!Number.isSafeInteger(at) || !Number.isSafeInteger(length) || at < 0 || length < 0 ||
            at + length > this.size) throw new Error('Invalid media read');
    }
    inMemory(at, length) {
        return this.blobs.filter(item => item.at < at + length && item.at + item.blob.size > at)
            .map(item => item.blob.slice(Math.max(0, at - item.at), at + length - item.at));
    }
    read(at, length) {
        this.check(at, length);
        const bytes = new Uint8Array(length), disk = Math.max(0, Math.min(length, this.saved - at));
        for (let done = 0; done < disk;) {
            const count = this.handle.read(bytes.subarray(done, disk), { at: at + done });
            if (!count) throw new Error('Incomplete media file');
            done += count;
        }
        let done = disk;
        if (done < length) for (const blob of this.inMemory(at, length)) { bytes.set(readBlob(blob), done); done += blob.size; }
        return bytes;
    }
    async close() {
        if (!this.handle) return;
        this.handle.flush(); this.handle.close();
        this.file = await this.fileHandle.getFile();
    }
    copyTo(movie, at, length) {
        this.check(at, length);
        if (at < this.saved && length) movie.add(this.file.slice(at, Math.min(at + length, this.saved)));
        if (at + length > this.saved) this.inMemory(at, length).forEach(blob => movie.add(blob));
    }
}

export class Movie {
    constructor() { this.parts = []; this.size = 0; this.handle = { truncate() {}, flush() {} }; }
    write(bytes) { this.parts.push(bytes); this.size += bytes.length; }
    add(blob) { this.parts.push(blob); this.size += blob.size; }
    finish() { this.blob = new Blob(this.parts, { type: 'video/mp4' }); this.parts = null; return this.blob; }
    read(at, length) { return readBlob(this.blob.slice(at, at + length)); }
}
