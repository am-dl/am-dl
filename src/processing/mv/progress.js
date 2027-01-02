const labels = { video: 'Downloading video...', audio: 'Downloading audio...',
    captions: 'Extracting captions...', mux: 'Preparing file...', complete: 'Complete' };

export function musicVideoProgressLabel({ stage, downloadedBytes, totalBytes }) {
    const label = labels[stage] || 'Processing...';
    if (!['video', 'audio'].includes(stage) || !Number.isSafeInteger(downloadedBytes) || downloadedBytes < 0) return label;
    const downloaded = (downloadedBytes / 1048576).toFixed(2);
    if (Number.isSafeInteger(totalBytes) && totalBytes > 0 && totalBytes >= downloadedBytes) {
        return `${label} ${downloaded} / ${(totalBytes / 1048576).toFixed(2)} MB`;
    }
    return `${label} ${downloaded} MB (total unknown)`;
}
