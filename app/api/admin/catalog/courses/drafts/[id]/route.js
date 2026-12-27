import { isAuthenticated } from '../../../../../../../lib/dashboard-auth';
import { deleteCourseDraft } from '../../../../../../../lib/catalog-drafts';
import { json, unauthorized } from '../../../../../../../lib/catalog-admin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Discard a course draft (the published course, if any, is untouched). */
export async function DELETE(request, { params }) {
    if (!isAuthenticated(request)) return unauthorized();
    try {
        const removed = await deleteCourseDraft({ draftId: params.id });
        return json({ success: true, removed });
    } catch (error) {
        console.error('[admin/catalog/courses/drafts/:id] delete failed:', error);
        return json({ success: false, message: 'Could not discard the draft. Please try again.' }, 503);
    }
}
