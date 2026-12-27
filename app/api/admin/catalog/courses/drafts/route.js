import { isAuthenticated } from '../../../../../../lib/dashboard-auth';
import { getCatalogCoursesCollection } from '../../../../../../lib/mongodb';
import { toObjectId } from '../../../../../../lib/catalog-store';
import { sanitizeCourseDraft, saveCourseDraft } from '../../../../../../lib/catalog-drafts';
import { json, unauthorized, readJson } from '../../../../../../lib/catalog-admin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * "Save as Draft" for a course: { form, courseId? , draftId? }.
 * Saves the form as it stands — nothing on the website changes. A course id
 * saves (or replaces) that course's draft; otherwise a new course's draft is
 * created, or updated when `draftId` names one. Returns { id, savedAt }.
 */
export async function POST(request) {
    if (!isAuthenticated(request)) return unauthorized();
    const body = await readJson(request);
    const form = sanitizeCourseDraft(body?.form);
    if (!form) return json({ success: false, message: 'The draft is too large or not a course form.' }, 400);
    try {
        let courseId = null;
        if (body.courseId) {
            const _id = toObjectId(body.courseId);
            const exists = _id && await (await getCatalogCoursesCollection()).findOne({ _id }, { projection: { _id: 1 } });
            if (!exists) return json({ success: false, message: 'That course no longer exists.' }, 404);
            courseId = String(_id);
        }
        const saved = await saveCourseDraft({ form, courseId, draftId: body.draftId || null });
        return json({ success: true, ...saved });
    } catch (error) {
        console.error('[admin/catalog/courses/drafts] save failed:', error);
        return json({ success: false, message: 'Could not save the draft. Please try again.' }, 503);
    }
}
