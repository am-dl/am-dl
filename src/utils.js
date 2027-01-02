export function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

export function plainNotes(notes) {
    return notes.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
}

export function extractTagValue(tagValue) {
    if (!tagValue) return null;
    if (Array.isArray(tagValue) && tagValue.length > 0 && Array.isArray(tagValue[0])) {
        return { num: tagValue[0][0] || null, total: tagValue[0][1] || null };
    }
    if (Array.isArray(tagValue) && tagValue.length > 0) {
        return tagValue[0];
    }
    return tagValue;
}

export function getTrackNumber(tags) {
    if (!tags) return '';
    const trkn = extractTagValue(tags.trkn);
    return (trkn && typeof trkn === 'object') ? String(trkn.num || '') : '';
}

export function getTrackTotal(tags) {
    if (!tags) return '';
    const trkn = extractTagValue(tags.trkn);
    return (trkn && typeof trkn === 'object') ? String(trkn.total || '') : '';
}

export function getDiscNumber(tags) {
    if (!tags) return '1';
    const disk = extractTagValue(tags.disk);
    return (disk && typeof disk === 'object') ? String(disk.num || 1) : '1';
}

export function getDiscTotal(tags) {
    if (!tags) return '';
    const disk = extractTagValue(tags.disk);
    return (disk && typeof disk === 'object') ? String(disk.total || '') : '';
}

export async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return;
    }

    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.setAttribute('readonly', '');
    textArea.style.position = 'fixed';
    textArea.style.left = '-9999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const success = document.execCommand('copy');
    document.body.removeChild(textArea);
    if (!success) {
        throw new Error('copy-failed');
    }
}
