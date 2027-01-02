// throws on anything unexpected. with a wrong edit list the song would start or end
// in the wrong place
const fail = () => { throw new Error('Unsupported Atmos presentation timeline'); };

const bytes = input => input instanceof Uint8Array ? input : new Uint8Array(input);
const typeAt = (b, p) => String.fromCharCode(...b.subarray(p, p + 4));

function parse(input) {
    const b = bytes(input), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    function boxes(start, end) {
        const result = [];
        while (start < end) {
            if (start + 8 > end) fail();
            let size = v.getUint32(start), header = 8;
            if (size === 1) {
                if (start + 16 > end) fail();
                size = Number(v.getBigUint64(start + 8)); header = 16;
            } else if (size === 0) size = end - start;
            if (!Number.isSafeInteger(size) || size < header || start + size > end) fail();
            result.push({ start, end: start + size, data: start + header, header, type: typeAt(b, start + 4) });
            start += size;
        }
        return result;
    }
    const children = box => boxes(box.data, box.end);
    const one = (list, type) => {
        const found = list.filter(box => box.type === type);
        if (found.length !== 1) fail();
        return found[0];
    };
    const top = boxes(0, b.length);
    if (!top.some(box => box.type === 'moov')) return null;
    const moov = one(top, 'moov'), movie = children(moov);
    const tracks = movie.filter(box => box.type === 'trak');
    // one audio track expected. with more we can't tell which to fix
    if (tracks.length !== 1) fail();
    const trak = tracks[0], track = children(trak), mdia = one(track, 'mdia'), media = children(mdia);
    const hdlr = one(media, 'hdlr');
    if (hdlr.data + 12 > hdlr.end || typeAt(b, hdlr.data + 8) !== 'soun') fail();
    const minf = one(media, 'minf'), stbl = one(children(minf), 'stbl'), tables = children(stbl);
    const stsd = one(tables, 'stsd');
    if (stsd.data + 8 > stsd.end) fail();
    const entries = boxes(stsd.data + 8, stsd.end);
    if (!entries.length || entries.length !== v.getUint32(stsd.data + 4)) fail();
    let decoder = null;
    let missingDecoder = false;
    for (const entry of entries) {
        if (entry.type !== 'ec-3' && entry.type !== 'enca') return null;
        if (entry.data + 28 > entry.end) fail();
        const version = v.getUint16(entry.data + 8);
        if (version > 2) fail();
        const prefix = 28 + (version === 1 ? 16 : version === 2 ? 36 : 0);
        if (entry.data + prefix > entry.end) fail();
        if (entry.type !== 'ec-3') {
            const sinf = one(boxes(entry.data + prefix, entry.end), 'sinf');
            const frma = one(children(sinf), 'frma');
            if (frma.data + 4 > frma.end || typeAt(b, frma.data) !== 'ec-3') return null;
        }
        const configs = boxes(entry.data + prefix, entry.end).filter(box => box.type === 'dec3');
        if (configs.length > 1) fail();
        const dec3 = configs[0];
        if (!dec3) { if (decoder) fail(); missingDecoder = true; continue; }
        if (missingDecoder) fail();
        const value = b.slice(dec3.start, dec3.end);
        if (decoder && (decoder.length !== value.length || !decoder.every((byte, i) => byte === value[i]))) fail();
        decoder = value;
    }
    const mvhd = one(movie, 'mvhd'), tkhd = one(track, 'tkhd'), mdhd = one(media, 'mdhd');
    function clock(box, isTrack = false) {
        if (box.data + 4 > box.end || b[box.data] > 1) fail();
        const version = b[box.data], duration = box.data + (isTrack ? (version ? 28 : 20) : (version ? 24 : 16));
        if (duration + (version ? 8 : 4) > box.end) fail();
        const scale = isTrack ? null : v.getUint32(duration - 4);
        if (scale === 0) fail();
        return { version, duration, scale };
    }
    return { b, v, top, moov, trak, track, mvhd, tkhd, mdhd, tables, boxes, children, one, decoder,
        movieClock: clock(mvhd), mediaClock: clock(mdhd), trackClock: clock(tkhd, true) };
}

function timeline(p) {
    const { b, v, top, children, one, tables } = p;
    const runs = [];
    let count = 0, duration = 0n;
    const add = (n, d) => {
        if (!n || !d || !Number.isSafeInteger(count + n)) fail();
        count += n; duration += BigInt(n) * BigInt(d);
        const last = runs[runs.length - 1];
        if (last?.[1] === d) last[0] += n; else runs.push([n, d]);
    };
    const fragments = top.filter(box => box.type === 'moof');
    if (!fragments.length) {
        const stts = one(tables, 'stts');
        if (stts.data + 8 > stts.end) fail();
        const n = v.getUint32(stts.data + 4);
        if (stts.data + 8 + n * 8 !== stts.end) fail();
        for (let i = 0; i < n; i++) add(v.getUint32(stts.data + 8 + i * 8), v.getUint32(stts.data + 12 + i * 8));
        const stsz = one(tables, 'stsz');
        if (stsz.data + 12 > stsz.end || v.getUint32(stsz.data + 8) !== count ||
            stsz.data + 12 + (v.getUint32(stsz.data + 4) ? 0 : count * 4) !== stsz.end) fail();
        const ctts = tables.find(box => box.type === 'ctts');
        if (ctts) {
            if (ctts.data + 8 > ctts.end) fail();
            const n = v.getUint32(ctts.data + 4);
            if (ctts.data + 8 + n * 8 !== ctts.end) fail();
            for (let i = 0; i < n; i++) if (v.getUint32(ctts.data + 12 + i * 8)) fail();
        }
    } else {
        const tk = p.trackClock;
        const id = v.getUint32(p.tkhd.data + (tk.version ? 20 : 12));
        const mvex = one(children(p.moov), 'mvex');
        const defaults = children(mvex).filter(box => box.type === 'trex' && box.data + 24 <= box.end && v.getUint32(box.data + 4) === id);
        if (defaults.length !== 1) fail();
        const defaultDuration = v.getUint32(defaults[0].data + 12);
        for (const moof of fragments) {
            const traf = one(children(moof), 'traf'), boxes = children(traf), tfhd = one(boxes, 'tfhd');
            if (tfhd.data + 8 > tfhd.end || v.getUint32(tfhd.data + 4) !== id) fail();
            const flags = v.getUint32(tfhd.data) & 0xffffff;
            let at = tfhd.data + 8 + ((flags & 1) ? 8 : 0) + ((flags & 2) ? 4 : 0), d = defaultDuration;
            if (flags & 8) { if (at + 4 > tfhd.end) fail(); d = v.getUint32(at); }
            const tfdt = one(boxes, 'tfdt');
            if (tfdt.data + 4 > tfdt.end || b[tfdt.data] > 1 || tfdt.data + (b[tfdt.data] ? 12 : 8) > tfdt.end) fail();
            const start = b[tfdt.data] ? v.getBigUint64(tfdt.data + 4) : BigInt(v.getUint32(tfdt.data + 4));
            if (start !== duration) fail();
            const truns = boxes.filter(box => box.type === 'trun');
            if (!truns.length) fail();
            for (const trun of truns) {
                if (trun.data + 8 > trun.end) fail();
                const f = v.getUint32(trun.data) & 0xffffff, n = v.getUint32(trun.data + 4);
                const stride = [256, 512, 1024, 2048].filter(flag => f & flag).length * 4;
                let pos = trun.data + 8 + ((f & 1) ? 4 : 0) + ((f & 4) ? 4 : 0);
                if (pos + n * stride !== trun.end || !n) fail();
                if (!stride) { add(n, d); continue; }
                for (let i = 0; i < n; i++, pos += stride) {
                    if ((f & 2048) && v.getUint32(pos + stride - 4)) fail();
                    add(1, (f & 256) ? v.getUint32(pos) : d);
                }
            }
        }
    }
    if (!count) fail();
    return { runs, count, duration };
}

function seamlessGroups(p) {
    const descriptions = [], runs = [];
    const append = (n, index) => {
        if (!n) fail();
        const last = runs[runs.length - 1];
        if (last?.[1] === index) last[0] += n; else runs.push([n, index]);
    };
    const fragments = p.top.filter(box => box.type === 'moof');
    const scopes = fragments.length ? fragments.map(box => p.children(p.one(p.children(box), 'traf'))) : [p.tables];
    let found = false;
    for (const scope of scopes) {
        const groups = scope.filter(box => box.type === 'sgpd' || box.type === 'sbgp');
        for (const box of groups) {
            if (box.data + 8 > box.end) fail();
            const type = typeAt(p.b, box.data + 4);
            // seig is only about encryption, fine to drop. anything else may affect playback
            if (type !== 'seam' && type !== 'seig') fail();
        }
        const seam = groups.filter(box => typeAt(p.b, box.data + 4) === 'seam');
        let sampleCount;
        if (fragments.length) {
            sampleCount = scope.filter(box => box.type === 'trun').reduce((n, box) => {
                if (box.data + 8 > box.end) fail();
                return n + p.v.getUint32(box.data + 4);
            }, 0);
        } else sampleCount = timeline(p).count;
        if (!seam.length) { append(sampleCount, 0); continue; }
        found = true;
        const sgpd = p.one(seam, 'sgpd'), sbgp = p.one(seam, 'sbgp');
        // Apple's seam description is a 16-byte UUID. we don't handle anything else
        if (sgpd.data + 16 > sgpd.end || p.b[sgpd.data] !== 1 || p.v.getUint32(sgpd.data + 8) !== 16 ||
            (p.v.getUint32(sgpd.data) & 0xffffff)) fail();
        const n = p.v.getUint32(sgpd.data + 12), indexes = [];
        if (!n || sgpd.data + 16 + n * 16 !== sgpd.end) fail();
        for (let i = 0; i < n; i++) {
            const uuid = p.b.slice(sgpd.data + 16 + i * 16, sgpd.data + 32 + i * 16);
            let index = descriptions.findIndex(value => value.every((byte, i) => byte === uuid[i]));
            if (index === -1) { index = descriptions.length; descriptions.push(uuid); }
            indexes.push(index + 1);
        }
        if (sbgp.data + 12 > sbgp.end || p.b[sbgp.data] !== 0 || (p.v.getUint32(sbgp.data) & 0xffffff)) fail();
        const count = p.v.getUint32(sbgp.data + 8);
        if (sbgp.data + 12 + count * 8 !== sbgp.end) fail();
        let mapped = 0;
        for (let i = 0; i < count; i++) {
            const at = sbgp.data + 12 + i * 8, length = p.v.getUint32(at), raw = p.v.getUint32(at + 4);
            const local = fragments.length ? raw - 65536 : raw;
            if (raw && (local < 1 || local > indexes.length)) fail();
            append(length, raw ? indexes[local - 1] : 0); mapped += length;
        }
        if (mapped > sampleCount) fail();
        if (mapped < sampleCount) append(sampleCount - mapped, 0);
    }
    if (!found) return null;
    const sgpd = new Uint8Array(24 + descriptions.length * 16), sbgp = new Uint8Array(20 + runs.length * 8);
    for (const [box, type] of [[sgpd, 'sgpd'], [sbgp, 'sbgp']]) {
        new DataView(box.buffer).setUint32(0, box.length);
        box.set([...type].map(c => c.charCodeAt(0)), 4); box.set([115,101,97,109], 12);
    }
    const gv = new DataView(sgpd.buffer), bv = new DataView(sbgp.buffer);
    sgpd[8] = 1; gv.setUint32(16, 16); gv.setUint32(20, descriptions.length);
    descriptions.forEach((uuid, i) => sgpd.set(uuid, 24 + i * 16));
    bv.setUint32(16, runs.length);
    runs.forEach(([count, index], i) => { bv.setUint32(20 + i * 8, count); bv.setUint32(24 + i * 8, index); });
    const result = new Uint8Array(sgpd.length + sbgp.length); result.set(sgpd); result.set(sbgp, sgpd.length);
    return result;
}

export function readAtmosTiming(input) {
    if (bytes(input).length < 8) return null;
    const p = parse(input);
    if (!p) return null;
    const edits = p.track.filter(box => box.type === 'edts');
    const groups = seamlessGroups(p);
    if (!edits.length) return groups ? { entries: [], movieScale: p.movieClock.scale, mediaScale: p.mediaClock.scale, decoder: p.decoder, groups, ...timeline(p) } : null;
    if (edits.length !== 1) fail();
    const elst = p.one(p.children(edits[0]), 'elst'), { b, v } = p;
    if (elst.data + 8 > elst.end || b[elst.data] > 1 || (v.getUint32(elst.data) & 0xffffff)) fail();
    const version = b[elst.data], count = v.getUint32(elst.data + 4), stride = version ? 20 : 12;
    if (!count || elst.data + 8 + count * stride !== elst.end) fail();
    const entries = [];
    for (let i = 0; i < count; i++) {
        const at = elst.data + 8 + i * stride;
        const duration = version ? v.getBigUint64(at) : BigInt(v.getUint32(at));
        const time = version ? v.getBigInt64(at + 8) : BigInt(v.getInt32(at + 4));
        if (time < -1n || v.getInt32(at + stride - 4) !== 65536 || (!duration && (time < 0n || i !== count - 1))) fail();
        entries.push({ duration, time });
    }
    return { entries, movieScale: p.movieClock.scale, mediaScale: p.mediaClock.scale, decoder: p.decoder, groups, ...timeline(p) };
}

export function restoreAtmosTiming(input, timing) {
    if (!timing) return input;
    const p = parse(input);
    if (!p) fail();
    // a fragmented file still has its own edit list and timestamps
    if (p.top.some(box => box.type === 'moof')) return input;
    const target = timeline(p);
    const mediaDuration = p.mediaClock.version ? p.v.getBigUint64(p.mediaClock.duration) : BigInt(p.v.getUint32(p.mediaClock.duration));
    if (p.mediaClock.scale !== timing.mediaScale || target.duration !== timing.duration || mediaDuration !== target.duration ||
        JSON.stringify(target.runs) !== JSON.stringify(timing.runs)) fail();
    if (timing.decoder && (!p.decoder || p.decoder.length !== timing.decoder.length ||
        !p.decoder.every((byte, i) => byte === timing.decoder[i]))) fail();
    // older FFmpeg can't set movie_timescale, so find one that fits both clocks.
    // only one track, nothing else to rescale
    const gcd = (a, b) => b ? gcd(b, a % b) : a;
    const movieScale = timing.entries.length
        ? timing.movieScale / gcd(timing.movieScale, timing.mediaScale) * timing.mediaScale : p.movieClock.scale;
    if (!Number.isSafeInteger(movieScale) || movieScale < 1 || movieScale > 0xffffffff) fail();
    const scale = value => {
        const n = value * BigInt(movieScale), d = BigInt(timing.movieScale);
        // rounding shifts the timing, bail out
        if (n % d) fail();
        return n / d;
    };
    const entries = timing.entries.map(({ duration, time }) => {
        if (time > target.duration) fail();
        let ticks;
        if (duration) {
            ticks = scale(duration);
            if (time >= 0n && duration * BigInt(timing.mediaScale) > (target.duration - time) * BigInt(timing.movieScale)) fail();
        } else {
            const n = (target.duration - time) * BigInt(movieScale), d = BigInt(timing.mediaScale);
            if (n % d) fail();
            ticks = n / d;
        }
        return { duration: ticks, time };
    });
    const total = entries.reduce((n, entry) => n + entry.duration, 0n);
    if (total > 0xffffffffffffffffn || entries.some(entry => entry.duration > 0xffffffffffffffffn)) fail();
    const version = entries.some(e => e.duration > 0xffffffffn || e.time > 0x7fffffffn) ? 1 : 0;
    const stride = version ? 20 : 12, edts = new Uint8Array(24 + entries.length * stride), ev = new DataView(edts.buffer);
    ev.setUint32(0, edts.length); edts.set([101,100,116,115],4);
    ev.setUint32(8, edts.length - 8); edts.set([101,108,115,116],12); edts[16] = version;
    ev.setUint32(20, entries.length);
    entries.forEach((e, i) => {
        const at = 24 + i * stride;
        if (version) { ev.setBigUint64(at, e.duration); ev.setBigInt64(at + 8, e.time); }
        else { ev.setUint32(at, Number(e.duration)); ev.setInt32(at + 4, Number(e.time)); }
        ev.setInt32(at + stride - 4, 65536);
    });
    const existing = p.track.filter(box => box.type === 'edts');
    if (existing.length > 1) fail();
    let result = input;
    const sameBytes = (at, data) => data.every((value, i) => p.b[at + i] === value);
    const durationOf = clock => clock.version ? p.v.getBigUint64(clock.duration) : BigInt(p.v.getUint32(clock.duration));
    const editsMatch = existing.length === 1 && existing[0].end - existing[0].start === edts.length &&
        sameBytes(existing[0].start, edts) && p.movieClock.scale === movieScale &&
        durationOf(p.movieClock) === total && durationOf(p.trackClock) === total;
    if (entries.length && !editsMatch) {
        const old = existing[0], start = old?.start ?? p.tkhd.end, end = old?.end ?? start;
        result = splice(p, start, end, edts, [p.moov, p.trak]);
        const q = parse(result);
        q.v.setUint32(q.movieClock.duration - 4, movieScale);
        for (const clock of [q.movieClock, q.trackClock]) {
            if (!clock.version && total > 0xffffffffn) fail();
            if (clock.version) q.v.setBigUint64(clock.duration, total); else q.v.setUint32(clock.duration, Number(total));
        }
    }
    if (timing.groups) {
        const q = parse(result);
        const old = q.tables.filter(box => (box.type === 'sgpd' || box.type === 'sbgp') && typeAt(q.b, box.data + 4) === 'seam');
        const ordered = old.slice().sort((a, b) => a.start - b.start);
        const groupsMatch = ordered.length === 2 && ordered[0].type === 'sgpd' && ordered[1].type === 'sbgp' &&
            ordered[0].end === ordered[1].start && ordered[1].end - ordered[0].start === timing.groups.length &&
            timing.groups.every((value, i) => q.b[ordered[0].start + i] === value);
        if (groupsMatch) return result;
        for (const box of old.sort((a, b) => b.start - a.start)) {
            const current = parse(result);
            const mdia = current.one(current.track, 'mdia'), minf = current.one(current.children(mdia), 'minf');
            const stbl = current.one(current.children(minf), 'stbl');
            result = splice(current, box.start, box.end, new Uint8Array(), [current.moov, current.trak, mdia, minf, stbl]);
        }
        const current = parse(result), mdia = current.one(current.track, 'mdia'), minf = current.one(current.children(mdia), 'minf');
        const targetStbl = current.one(current.children(minf), 'stbl');
        result = splice(current, targetStbl.end, targetStbl.end, timing.groups, [current.moov, current.trak, mdia, minf, targetStbl]);
    }
    return result;
}

function splice(p, start, end, inserted, ancestors) {
    const delta = inserted.length - (end - start), out = new Uint8Array(p.b.length + delta);
    out.set(p.b.subarray(0, start)); out.set(inserted, start); out.set(p.b.subarray(end), start + inserted.length);
    const ov = new DataView(out.buffer);
    for (const box of ancestors) {
        const size = box.end - box.start + delta;
        if (box.header === 16) ov.setBigUint64(box.start + 8, BigInt(size));
        else { if (size > 0xffffffff) fail(); ov.setUint32(box.start, size); }
    }
    const q = parse(out);
    for (const box of q.tables.filter(box => box.type === 'stco' || box.type === 'co64')) {
        if (box.data + 8 > box.end) fail();
        const n = q.v.getUint32(box.data + 4), wide = box.type === 'co64', stride = wide ? 8 : 4;
        if (box.data + 8 + n * stride !== box.end) fail();
        for (let i = 0; i < n; i++) {
            const at = box.data + 8 + i * stride;
            let offset = wide ? q.v.getBigUint64(at) : BigInt(q.v.getUint32(at));
            if (offset >= BigInt(end)) offset += BigInt(delta);
            else if (offset >= BigInt(start)) fail();
            if (offset < 0n || offset >= BigInt(out.length) || (!wide && offset > 0xffffffffn)) fail();
            if (wide) q.v.setBigUint64(at, offset); else q.v.setUint32(at, Number(offset));
        }
    }
    return out.buffer;
}
