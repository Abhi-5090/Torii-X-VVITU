import { NextResponse } from 'next/server';
import { getAnnouncementsCollection } from '../../../../lib/mongodb';

// Public — the landing page polls this instead of importing a static file, so
// an admin's new announcement goes live to every visitor immediately.
//
// Every live announcement, newest first (`announcements`) — the pop-up turns
// through them as a carousel. `announcement` (the newest) is kept for any
// older caller. Capped so a forgotten pile of live posters cannot turn the
// carousel into a spinning wheel.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_LIVE = 8;

export async function GET() {
    try {
        const collection = await getAnnouncementsCollection();
        const docs = await collection
            .find({ isActive: true }, { projection: { imageData: 0, mobileImageData: 0 } })
            .sort({ createdAt: -1 })
            .limit(MAX_LIVE)
            .toArray();

        const announcements = docs.map((doc) => ({
            id: String(doc._id),
            // Versioned by the last edit so a replaced poster is never served stale.
            image: `/api/announcements/image/${doc._id}?v=${new Date(doc.updatedAt || doc.createdAt).getTime()}`,
            // Phones get the dedicated 4:5 poster only when one was uploaded AND
            // the admin has it switched on; otherwise the web/tablet artwork.
            mobileImage: doc.hasMobile && doc.mobileEnabled !== false
                ? `/api/announcements/image/${doc._id}?variant=mobile&v=${doc.mobileVersion || new Date(doc.updatedAt || doc.createdAt).getTime()}`
                : null,
            exclusiveFor: doc.exclusiveFor,
            title: doc.title || null,
            note: doc.note || null,
            createdAt: doc.createdAt
        }));

        return NextResponse.json({ success: true, announcements, announcement: announcements[0] || null });
    } catch (error) {
        console.error('[announcements/active] failed:', error);
        // Fail soft — a broken announcement fetch should never block the landing page.
        return NextResponse.json({ success: true, announcements: [], announcement: null });
    }
}
