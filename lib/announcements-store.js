// Announcements — server-side helpers. SERVER ONLY (§8.7).
//
// Posters: any size or shape is accepted. Each is re-encoded (long edge up to
// 2000px, JPEG) and its real width / height are stored, so the pop-up can cut
// a single announcement's card to the poster's own shape and fit everything
// else into the carousel's 3:4 frame without cropping.

import sharp from 'sharp';
import { getAnnouncementsCollection } from './mongodb';
import { queueFilter, CAROUSEL_SORT } from './announcement-schedule';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // after the browser has shrunk it

/** An uploaded File → { buffer, width, height } (JPEG, long edge ≤ 2000px). */
export async function processPoster(file) {
    const raw = Buffer.from(await file.arrayBuffer());
    const { data, info } = await sharp(raw)
        .rotate() // honour the camera's orientation flag
        .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }) // a transparent PNG gets white, not black
        .jpeg({ quality: 86, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height };
}

/**
 * Put announcement `id` at `index` (0 = first) in the carousel's queue (live +
 * scheduled) and renumber the queue 0…n, so positions never collide or gap.
 */
export async function placeAt(id, index, now = new Date()) {
    const collection = await getAnnouncementsCollection();
    const queue = await collection.find(queueFilter(now), { projection: { _id: 1 } }).sort(CAROUSEL_SORT).toArray();
    const ids = queue.map((d) => String(d._id)).filter((x) => x !== String(id));
    const at = Math.max(0, Math.min(Number.isInteger(index) ? index : 0, ids.length));
    ids.splice(at, 0, String(id));
    await Promise.all(ids.map((x, i) => {
        const doc = queue.find((d) => String(d._id) === x);
        return collection.updateOne({ _id: doc ? doc._id : id }, { $set: { position: i } });
    }));
}

/** Save a new queue order: `ids` = every live + scheduled announcement once. */
export async function saveOrder(ids, now = new Date()) {
    const collection = await getAnnouncementsCollection();
    const queue = await collection.find(queueFilter(now), { projection: { _id: 1 } }).toArray();
    const have = new Set(queue.map((d) => String(d._id)));
    if (ids.length !== have.size || !ids.every((x) => have.has(x))) return false;
    const byId = new Map(queue.map((d) => [String(d._id), d._id]));
    await Promise.all(ids.map((x, i) => collection.updateOne({ _id: byId.get(x) }, { $set: { position: i } })));
    return true;
}
