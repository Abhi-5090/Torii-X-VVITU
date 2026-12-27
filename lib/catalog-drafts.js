// Course drafts — "Save as Draft" in Admin → Website → Courses We Offer.
// SERVER ONLY (§8.7).
//
// A draft is the course form exactly as the admin left it: half-finished on
// purpose, so it is NOT validated like a course (that happens when the course
// is saved for real). It is only trimmed to the known fields and a sane size.
// The website never reads drafts; a course goes live only through the normal
// "Add Course" / "Save Changes".
//
//   existing course → one draft, keyed by courseId
//   new course      → its own draft (courseId: null), kept until saved or discarded
//
// Pictures uploaded into a draft are claimed (so the 24h sweep of unsaved
// uploads leaves them) and listed in `imageIds`, which releaseImages() checks
// before deleting anything.

import { ObjectId } from 'mongodb';
import { getCatalogDraftsCollection } from './mongodb';
import { imageIdsOf, claimImages, releaseImages, toObjectId } from './catalog-store';

const MAX_BYTES = 400 * 1024;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const pic = (v) => (v && typeof v === 'object' && typeof v.src === 'string' ? { src: v.src.slice(0, 300) } : null);

/** The course form, trimmed to known fields. Null when it is not a form. */
export function sanitizeCourseDraft(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    try { if (JSON.stringify(raw).length > MAX_BYTES) return null; } catch { return null; }
    const card = obj(raw.card);
    const icon = obj(card.icon);
    return {
        title: str(raw.title, 200),
        level: str(raw.level, 200),
        prerequisites: str(raw.prerequisites, 600),
        overview: str(raw.overview, 4000),
        outcomes: arr(raw.outcomes, 40).map((x) => str(x, 400)),
        journey: arr(raw.journey, 30).map((n) => ({
            image: pic(obj(n).image),
            label: str(obj(n).label, 200),
            caption: str(obj(n).caption, 400),
            tags: arr(obj(n).tags, 12).map((t) => str(t, 60)),
            fit: obj(n).fit === 'contain' ? 'contain' : 'cover',
            destination: Boolean(obj(n).destination),
        })),
        modules: arr(raw.modules, 60).map((m) => ({
            title: str(obj(m).title, 200),
            duration: str(obj(m).duration, 80),
            topics: arr(obj(m).topics, 80).map((t) => str(t, 300)),
        })),
        card: {
            show: card.show !== false,
            title: str(card.title, 200),
            categoryLabel: str(card.categoryLabel, 120),
            programKey: str(card.programKey, 80),
            programLabel: str(card.programLabel, 200),
            yearLabel: str(card.yearLabel, 120),
            description: str(card.description, 1200),
            highlights: arr(card.highlights, 20).map((x) => str(x, 300)),
            tags: arr(card.tags, 12).map((t) => str(t, 60)),
            icon: icon.type === 'image' && typeof icon.src === 'string'
                ? { type: 'image', src: icon.src.slice(0, 300) }
                : { type: 'builtin', key: str(icon.key, 40) || 'code' },
            accent: str(card.accent, 30) || 'coral',
            featured: Boolean(card.featured),
        },
    };
}

/** Uploaded pictures a draft holds (roadmap images, an uploaded card icon). */
const draftImageIds = (form) => imageIdsOf({
    journey: form.journey,
    card: { icon: form.card?.icon?.type === 'image' ? { src: form.card.icon.src } : null },
});

const toAdmin = (d) => ({ id: String(d._id), courseId: d.courseId || null, title: d.title || '', savedAt: d.savedAt, form: d.form });

/** Every course draft, newest first (for the admin's course list). */
export async function listCourseDrafts() {
    const drafts = await getCatalogDraftsCollection();
    return (await drafts.find({ kind: 'course' }).sort({ savedAt: -1 }).toArray()).map(toAdmin);
}

/**
 * Save a draft. `courseId` → the draft of that course (one per course);
 * otherwise `draftId` → that new-course draft, or a new one. Returns the draft.
 */
export async function saveCourseDraft({ form, courseId = null, draftId = null }) {
    const drafts = await getCatalogDraftsCollection();
    const imageIds = draftImageIds(form);
    const now = new Date();
    const fields = { kind: 'course', title: form.title || form.card?.title || '', form, imageIds, savedAt: now };
    let before = null;
    let id;
    if (courseId) {
        before = await drafts.findOneAndUpdate(
            { kind: 'course', courseId },
            { $set: { ...fields, courseId } },
            { upsert: true, returnDocument: 'before' }
        );
        id = before?._id || (await drafts.findOne({ kind: 'course', courseId }, { projection: { _id: 1 } }))._id;
    } else {
        const _id = toObjectId(draftId);
        if (_id) before = await drafts.findOneAndUpdate({ _id, kind: 'course', courseId: null }, { $set: fields }, { returnDocument: 'before' });
        if (before) id = _id;
        else id = (await drafts.insertOne({ ...fields, courseId: null })).insertedId;
    }
    await claimImages(imageIds);
    // Pictures the earlier save held and this one doesn't.
    const stale = (before?.imageIds || []).filter((x) => !imageIds.includes(x));
    if (stale.length) await releaseImages(stale);
    return { id: String(id), savedAt: now.toISOString() };
}

/** Drop a draft (discarded, or its course was saved) and let go of its pictures. */
export async function deleteCourseDraft(filter) {
    const drafts = await getCatalogDraftsCollection();
    const query = filter.draftId
        ? { _id: toObjectId(filter.draftId) || new ObjectId('000000000000000000000000'), kind: 'course' }
        : { kind: 'course', courseId: filter.courseId };
    const doc = await drafts.findOneAndDelete(query);
    if (doc?.imageIds?.length) await releaseImages(doc.imageIds);
    return Boolean(doc);
}

