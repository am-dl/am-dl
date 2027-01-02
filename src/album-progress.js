export function createAlbumProgress(report, isCurrent = () => true) {
    let shown = 0;
    const emit = (percent, label) => {
        if (!isCurrent() || !Number.isFinite(percent)) return;
        // callbacks can arrive out of order and would move the bar backwards
        shown = Math.max(shown, Math.min(100, Math.max(0, percent)));
        report(shown, label);
    };
    return {
        report: emit,
        range: (start, end) => (percent, label) => {
            if (!Number.isFinite(percent)) return;
            emit(start + (end - start) * Math.min(100, Math.max(0, percent)) / 100, label);
        }
    };
}
