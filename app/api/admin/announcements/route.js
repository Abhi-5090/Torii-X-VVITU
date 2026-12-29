import { NextResponse } from 'next/server';
import { getAnnouncementsCollection } from '../../../../lib/mongodb';
import { isAuthenticated } from '../../../../lib/dashboard-auth';
import { PASSOUT_YEAR_PROGRAM_MAP } from '../../../../lib/registration-schema';
import { parseWhen, CAROUSEL_SORT } from '../../../../lib/announcement-schedule';
import { processPoster, placeAt, MAX_UPLOAD_BYTES } from '../../../../lib/announcements-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_TIERS = Object.keys(PASSOUT_YEAR_PROGRAM_MAP).map((y) => `${y} Passouts`);

/** Validate one uploaded poster. Returns an error string, or null when fine.
 *  `required: false` lets the mobile poster be skipped entirely. */
function validatePoster(file, { required, label }) {
    const missing = !file || typeof file === 'string' || !file.size;
    if (missing) return required ? `Please upload the ${label} poster.` : null;
    if (file.size > MAX_UPLOAD_BYTES) return `The ${label} poster is too large — please keep it under 8MB.`;
    if (!/^image\//.test(file.type || '')) return `The ${label} poster must be an image file (JPG, PNG or WEBP).`;
    return null;
}

/** List every announcement (newest first) — admin history view. Image bytes are
 *  never included here; the list only needs a small thumbnail-ready flag. */
export async function GET(request) {
    if (!isAuthenticated(request)) {
        return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }
    try {
        const collection = await getAnnouncementsCollection();
        const docs = await collection
            .find({}, { projection: { imageData: 0, mobileImageData: 0 } })
            .sort(CAROUSEL_SORT)
            .toArray();
        // `hasMobile` is derived server-side so the history list never has to
        // guess from a field it deliberately doesn't download.
        return NextResponse.json({ success: true, announcements: docs });
    } catch (error) {
        console.error('[dashboard/announcements] list failed:', error);
        return NextResponse.json({ success: false, message: 'Could not load announcements.' }, { status: 500 });
    }
}

/** Create an announcement. The main poster is required (any size or shape);
 *  a separate phone poster is optional. Fields:
 *    exclusiveFor  '' / 'everyone' → for everyone (no ribbon), or a batch label
 *                  ("2029 Passouts") shown as a ribbon — it never limits who sees it
 *    startsAt      ISO time to go live (empty → now); must be in the future
 *    endsAt        ISO time to come down by itself (optional, after startsAt)
 *    position      where it sits in the carousel (0 = first; default first)
 *  Several announcements can be live at once; they turn in a carousel. */
export async function POST(request) {
    if (!isAuthenticated(request)) {
        return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    let form;
    try {
        form = await request.formData();
    } catch {
        return NextResponse.json({ success: false, message: 'Invalid form submission.' }, { status: 400 });
    }

    const file = form.get('image');
    const mobileFile = form.get('mobileImage');
    const exclusiveFor = String(form.get('exclusiveFor') || '').trim();
    const title = String(form.get('title') || '').trim();
    const note = String(form.get('note') || '').trim();
    // Only meaningful when a mobile poster is actually attached.
    const mobileEnabled = String(form.get('mobileEnabled') ?? 'true') !== 'false';

    const errors = {};
    const imageError = validatePoster(file, { required: true, label: 'web & tablet' });
    if (imageError) errors.image = imageError;
    const mobileError = validatePoster(mobileFile, { required: false, label: 'mobile' });
    if (mobileError) errors.mobileImage = mobileError;

    // Empty or "everyone": shown to everyone with no ribbon (the default).
    const everyone = !exclusiveFor || exclusiveFor.toLowerCase() === 'everyone';
    if (!everyone && !VALID_TIERS.includes(exclusiveFor)) {
        errors.exclusiveFor = 'Please choose Everyone or a valid passout-year batch.';
    }

    const now = new Date();
    const start = parseWhen(form.get('startsAt'));
    const end = parseWhen(form.get('endsAt'));
    if (start.error) errors.startsAt = start.error;
    else if (start.date && start.date <= new Date(now.getTime() - 60 * 1000)) errors.startsAt = 'That time has already passed — pick a time in the future, or publish now.';
    if (end.error) errors.endsAt = end.error;
    else if (end.date && end.date <= (start.date || now)) errors.endsAt = 'The end time must be after it goes live.';
    const position = Number.parseInt(String(form.get('position') ?? '0'), 10);
    if (Object.keys(errors).length > 0) {
        return NextResponse.json({ success: false, message: 'Please correct the highlighted fields.', errors }, { status: 422 });
    }

    const hasMobileUpload = mobileFile && typeof mobileFile !== 'string' && mobileFile.size > 0;

    let poster, mobile = null;
    try {
        poster = await processPoster(file);
        if (hasMobileUpload) mobile = await processPoster(mobileFile);
    } catch (error) {
        console.error('[dashboard/announcements] image processing failed:', error);
        return NextResponse.json({ success: false, message: 'Could not process that image. Please try a different file.' }, { status: 400 });
    }

    let collection;
    try {
        collection = await getAnnouncementsCollection();
    } catch (error) {
        console.error('[dashboard/announcements] database connection failed:', error);
        return NextResponse.json({ success: false, message: 'We could not reach the database. Please try again.' }, { status: 503 });
    }

    try {
        // Several announcements can be live at once (2026-12-28): the home page
        // shows every live one, turning in a carousel. Publishing no longer
        // takes the others down — deactivate one from History to retire it.
        const doc = {
            exclusiveFor: everyone ? null : exclusiveFor,
            title: title || null,
            note: note || null,
            imageData: poster.buffer,
            imageContentType: 'image/jpeg',
            width: poster.width,
            height: poster.height,
            mobileImageData: mobile?.buffer || null,
            mobileImageContentType: mobile ? 'image/jpeg' : null,
            mobileWidth: mobile?.width || null,
            mobileHeight: mobile?.height || null,
            hasMobile: Boolean(mobile),
            // With no mobile poster there is nothing to switch on, so the flag
            // stays false and phones fall back to the web/tablet artwork.
            mobileEnabled: Boolean(mobile) && mobileEnabled,
            isActive: true,
            startsAt: start.date || null,
            endsAt: end.date || null,
            position: 0,
            createdAt: now,
            updatedAt: now
        };
        const result = await collection.insertOne(doc);
        await placeAt(result.insertedId, Number.isInteger(position) ? position : 0, now);
        const scheduled = Boolean(start.date && start.date > now);
        return NextResponse.json({
            success: true,
            message: scheduled ? 'Announcement scheduled.' : 'Announcement published.',
            scheduled,
            id: String(result.insertedId)
        }, { status: 201 });
    } catch (error) {
        console.error('[dashboard/announcements] insert failed:', error);
        return NextResponse.json({ success: false, message: 'Could not save the announcement. Please try again.' }, { status: 500 });
    }
}
