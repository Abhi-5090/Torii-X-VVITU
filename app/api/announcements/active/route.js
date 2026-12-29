import { NextResponse } from 'next/server';
import { getAnnouncementsCollection } from '../../../../lib/mongodb';
import { liveFilter, CAROUSEL_SORT } from '../../../../lib/announcement-schedule';

// Public — the landing page polls this instead of importing a static file, so
// an admin's new announcement goes live to every visitor immediately.
//
// Every announcement live RIGHT NOW (switched on, its start time reached, its
// end time not), in the carousel's order (`position`, then newest) — the
// pop-up turns through them. `nextChangeAt` is when the next scheduled one
// starts or a live one ends, so a page left open refreshes at that moment. `announcement` (the newest) is kept for any
// older caller. Capped so a forgotten pile of live posters cannot turn the
// carousel into a spinning wheel.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_LIVE = 8;

export async function GET() {
    try {
        const collection = await getAnnouncementsCollection();
        const now = new Date();
        const [docs, upcoming] = await Promise.all([
            collection
                .find(liveFilter(now), { projection: { imageData: 0, mobileImageData: 0 } })
                .sort(CAROUSEL_SORT)
                .limit(MAX_LIVE)
                .toArray(),
            // The soonest scheduled start, or end of a live one, still ahead.
            collection
                .aggregate([
                    { $match: { isActive: true, $or: [{ startsAt: { $gt: now } }, { endsAt: { $gt: now } }] } },
                    { $project: { t: { $min: [{ $cond: [{ $gt: ['$startsAt', now] }, '$startsAt', null] }, { $cond: [{ $gt: ['$endsAt', now] }, '$endsAt', null] }] } } },
                    { $match: { t: { $ne: null } } },
                    { $sort: { t: 1 } },
                    { $limit: 1 }
                ])
                .toArray()
        ]);

        const announcements = docs.map((doc) => ({
            id: String(doc._id),
            // Versioned by the last edit so a replaced poster is never served stale.
            image: `/api/announcements/image/${doc._id}?v=${new Date(doc.updatedAt || doc.createdAt).getTime()}`,
            // Phones get the dedicated 4:5 poster only when one was uploaded AND
            // the admin has it switched on; otherwise the web/tablet artwork.
            mobileImage: doc.hasMobile && doc.mobileEnabled !== false
                ? `/api/announcements/image/${doc._id}?variant=mobile&v=${doc.mobileVersion || new Date(doc.updatedAt || doc.createdAt).getTime()}`
                : null,
            exclusiveFor: doc.exclusiveFor || null,
            // The poster's own shape (width / height), so the card can fit it.
            ratio: doc.width && doc.height ? Math.round((doc.width / doc.height) * 1000) / 1000 : null,
            mobileRatio: doc.mobileWidth && doc.mobileHeight ? Math.round((doc.mobileWidth / doc.mobileHeight) * 1000) / 1000 : null,
            title: doc.title || null,
            note: doc.note || null,
            createdAt: doc.createdAt
        }));

        return NextResponse.json({
            success: true,
            announcements,
            announcement: announcements[0] || null,
            nextChangeAt: upcoming[0]?.t ? new Date(upcoming[0].t).toISOString() : null
        }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        console.error('[announcements/active] failed:', error);
        // Fail soft — a broken announcement fetch should never block the landing page.
        return NextResponse.json({ success: true, announcements: [], announcement: null });
    }
}
