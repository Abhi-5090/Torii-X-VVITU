import { isAuthenticated } from '../../../../../lib/dashboard-auth';
import { getSettingsCollection, getSelectionProcessesCollection } from '../../../../../lib/mongodb';
import { validateHeader } from '../../../../../lib/header-schema';
import { HEADER_ID } from '../../../../../lib/site-store';
import { getMergedCatalog, toObjectId } from '../../../../../lib/catalog-store';
import { siteChanged } from '../../../../../lib/site-admin';
import { json, unauthorized, invalid, readJson } from '../../../../../lib/catalog-admin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Save the header (Register and Join Community) as one document.
 * Beyond the shape (validateHeader), every programme option must point at a
 * programme that still exists and has a registration intake, and every process
 * option at a process that still exists — so a stale admin tab cannot save an
 * option that leads nowhere. (An option whose target is later deleted or
 * hidden simply drops off the site; see resolveRegisterOptions.)
 */
export async function PUT(request) {
    if (!isAuthenticated(request)) return unauthorized();
    const { ok, value, errors } = validateHeader((await readJson(request)) || {});
    if (!ok) return invalid(errors);
    try {
        const options = value.register.options;
        const programRefs = options.filter((o) => o.kind === 'program');
        const processRefs = options.filter((o) => o.kind === 'process');
        const found = {};
        if (programRefs.length) {
            const { programs } = await getMergedCatalog();
            const withIntake = new Set(programs.filter((p) => p.registrationKey).map((p) => p.key));
            programRefs.forEach((o) => {
                if (!withIntake.has(o.ref)) found[`register.options.${options.indexOf(o)}.ref`] = 'That programme no longer has a registration intake. Choose another.';
            });
        }
        if (processRefs.length) {
            const ids = processRefs.map((o) => toObjectId(o.ref)).filter(Boolean);
            const docs = await (await getSelectionProcessesCollection()).find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray();
            const have = new Set(docs.map((d) => String(d._id)));
            processRefs.forEach((o) => {
                if (!have.has(o.ref)) found[`register.options.${options.indexOf(o)}.ref`] = 'That selection process no longer exists. Choose another.';
            });
        }
        if (Object.keys(found).length) return invalid(found, 'An option points at something that no longer exists.');

        await (await getSettingsCollection()).updateOne(
            { _id: HEADER_ID },
            { $set: { ...value, updatedAt: new Date() } },
            { upsert: true }
        );
        siteChanged();
        return json({ success: true });
    } catch (error) {
        console.error('[admin/site/header] save failed:', error);
        return json({ success: false, message: 'Could not save. Please try again.' }, 503);
    }
}
