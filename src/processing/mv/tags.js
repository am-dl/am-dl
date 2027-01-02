import { MP4, MP4Cover, MP4FreeForm } from 'mp4processor';
import { box, child, replace } from './boxes.js';

export function tagMovieHeader(moov, tags, cover) {
    // only a small moov here, without the mdat.
    // tags are rendered separately because MP4.save shifts chunk offsets when it
    // inserts them. ours are already final and they'd get shifted twice
    const writer = new MP4(box('moov'));
    writer.tags = {};
    for (const [key, value] of Object.entries(tags || {})) {
        writer.tags[key] = key.startsWith('----') ? [new MP4FreeForm(String(Array.isArray(value) ? value[0] : value), 1)] : Array.isArray(value) ? value : [value];
    }
    if (cover?.length) writer.tags.covr = [new MP4Cover(cover, cover[0] === 255 && cover[1] === 216 ? MP4Cover.FORMAT_JPEG : MP4Cover.FORMAT_PNG)];
    const result = writer.save();
    return replace(moov, { udta: child(child(result, 'moov', 0), 'udta') });
}
