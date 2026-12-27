import { isAuthenticated } from '../../../../lib/dashboard-auth';
import { getCatalogProgramsCollection, getCatalogCoursesCollection, getRegistrationsCollection } from '../../../../lib/mongodb';
import { REGISTRATION_PROGRAMS } from '../../../../lib/registration-schema';
import { seedBuiltInCatalog, toAdminProgram, toAdminCourse } from '../../../../lib/catalog-store';
import { listCourseDrafts } from '../../../../lib/catalog-drafts';
import { json, unauthorized } from '../../../../lib/catalog-admin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Everything the Programs & Courses admin needs in one call: every programme
 * and course (hidden ones too) in order, plus the registration intakes a
 * programme can be linked to — each with how many students have registered
 * for it, so Programs We Offer shows the count on the programme's card.
 * Copies any built-in record not yet in the database first, so the whole
 * catalogue is editable.
 */
export async function GET(request) {
    if (!isAuthenticated(request)) return unauthorized();
    try {
        await seedBuiltInCatalog();
        const [programs, courses, counts, courseDrafts] = await Promise.all([
            getCatalogProgramsCollection().then((c) => c.find({}).sort({ order: 1, createdAt: 1 }).toArray()),
            getCatalogCoursesCollection().then((c) => c.find({}).sort({ order: 1, createdAt: 1 }).toArray()),
            // Registrations per intake. Fails soft: the cards just show no count.
            getRegistrationsCollection()
                .then((c) => c.aggregate([{ $group: { _id: '$programCode', n: { $sum: 1 } } }]).toArray())
                .catch(() => null),
            // "Save as Draft" course forms (never on the website).
            listCourseDrafts().catch(() => []),
        ]);
        const byCode = counts ? new Map(counts.map((r) => [r._id, r.n])) : null;
        return json({
            success: true,
            programs: programs.map(toAdminProgram),
            courses: courses.map(toAdminCourse),
            courseDrafts,
            intakes: REGISTRATION_PROGRAMS.map((p) => ({
                key: p.key, name: p.programName, code: p.code, yearLabel: p.yearLabel,
                registered: byCode ? byCode.get(p.code) || 0 : null,
            })),
        });
    } catch (error) {
        console.error('[admin/catalog] list failed:', error);
        return json({ success: false, message: 'Could not load programs and courses.' }, 500);
    }
}
