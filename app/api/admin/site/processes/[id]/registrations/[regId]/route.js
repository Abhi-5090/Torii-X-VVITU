import { isAuthenticated } from '../../../../../../../../lib/dashboard-auth';
import { getProcessRegistrationsCollection, getSelectionProcessesCollection } from '../../../../../../../../lib/mongodb';
import { validateAnswers, uniqueValueOf } from '../../../../../../../../lib/process-form-schema';
import { toObjectId } from '../../../../../../../../lib/catalog-store';
import { deleteRegistrationFiles } from '../../../../../../../../lib/registration-files';
import { json, unauthorized, readJson } from '../../../../../../../../lib/catalog-admin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Delete one registration (a test entry, a duplicate the student asked to remove…). */
export async function DELETE(request, { params }) {
    if (!isAuthenticated(request)) return unauthorized();
    const _id = toObjectId(params.regId);
    if (!_id) return json({ success: false, message: 'That registration no longer exists.' }, 404);
    try {
        const removed = await (await getProcessRegistrationsCollection()).findOneAndDelete({ _id, processId: params.id }, { projection: { registrationId: 1 } });
        if (!removed) return json({ success: false, message: 'That registration no longer exists.' }, 404);
        await deleteRegistrationFiles(removed.registrationId); // their resume etc. go with it
        return json({ success: true });
    } catch (error) {
        console.error('[admin/site/processes/:id/registrations/:regId] delete failed:', error);
        return json({ success: false, message: 'Could not delete the registration.' }, 503);
    }
}

const blank = (v) => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);

/**
 * Correct a registration (a misspelt name, a wrong mobile number…):
 * { answers: { fieldId: value } } — only the questions the admin changed.
 *
 * The same rules as the student's form (validateAnswers), with three limits:
 *   - only questions on the form as it stands; a removed question stays as sent
 *   - file answers (resume…) are not replaced here
 *   - for an eligibility drive the roll number and the list's details (name,
 *     branch…) are the college's list, not the student's answers — correct the
 *     list instead
 * "One registration per value" still holds: changing a roll number or email to
 * one another registration already uses is refused (409), atomically, by the
 * same unique index the form relies on.
 */
export async function PATCH(request, { params }) {
    if (!isAuthenticated(request)) return unauthorized();
    const _id = toObjectId(params.regId);
    const processOid = toObjectId(params.id);
    if (!_id || !processOid) return json({ success: false, message: 'That registration no longer exists.' }, 404);
    const body = await readJson(request);
    const patch = body?.answers && typeof body.answers === 'object' && !Array.isArray(body.answers) ? body.answers : null;
    if (!patch) return json({ success: false, message: 'Nothing to save.' }, 400);

    try {
        const [process, regs] = await Promise.all([
            getSelectionProcessesCollection().then((c) => c.findOne({ _id: processOid }, { projection: { name: 1, registration: 1 } })),
            getProcessRegistrationsCollection(),
        ]);
        if (!process) return json({ success: false, message: 'That process no longer exists.' }, 404);
        const existing = await regs.findOne({ _id, processId: params.id });
        if (!existing) return json({ success: false, message: 'That registration no longer exists.' }, 404);

        const editable = (process.registration?.fields || []).filter((f) => f.type !== 'file');
        const fields = editable.filter((f) => Object.prototype.hasOwnProperty.call(patch, f.id));
        if (!fields.length) return json({ success: false, message: 'Nothing to save.' }, 400);

        const { ok, errors, value } = validateAnswers(fields, patch);
        if (!ok) return json({ success: false, message: 'Please correct the highlighted fields.', errors }, 422);

        const set = {};
        const unset = {};
        for (const f of fields) {
            if (value[f.id] === undefined || blank(value[f.id])) unset[`answers.${f.id}`] = '';
            else set[`answers.${f.id}`] = value[f.id];
        }

        // "One registration per value": swap the changed fields' keys, keep the rest.
        const processId = params.id;
        const changedUnique = fields.filter((f) => f.unique);
        let uniqueKeys = existing.uniqueKeys || [];
        if (changedUnique.length) {
            const prefixes = changedUnique.map((f) => `${processId}|${f.id}|`);
            uniqueKeys = uniqueKeys.filter((k) => !prefixes.some((p) => k.startsWith(p)));
            changedUnique.forEach((f) => {
                if (!blank(value[f.id])) uniqueKeys.push(`${processId}|${f.id}|${uniqueValueOf(f, value[f.id])}`);
            });
            if (uniqueKeys.length) set.uniqueKeys = uniqueKeys;
            else unset.uniqueKeys = '';
        }

        const now = new Date();
        set.editedAt = now;
        const update = {
            $set: set,
            ...(Object.keys(unset).length ? { $unset: unset } : {}),
            // A short trail of what was corrected and when (latest 20).
            $push: { edits: { $each: [{ at: now, fields: fields.map((f) => f.label) }], $slice: -20 } },
        };

        let saved;
        try {
            saved = await regs.findOneAndUpdate({ _id, processId }, update, { returnDocument: 'after', projection: { uniqueKeys: 0 } });
        } catch (error) {
            if (error?.code !== 11000) throw error;
            const clash = await regs.findOne({ _id: { $ne: _id }, uniqueKeys: { $in: uniqueKeys } }, { projection: { uniqueKeys: 1 } });
            const taken = changedUnique.filter((f) => clash?.uniqueKeys?.includes(`${processId}|${f.id}|${uniqueValueOf(f, value[f.id])}`));
            const fieldErrors = Object.fromEntries((taken.length ? taken : changedUnique).map((f) => [f.id, `Another registration for ${process.name} already has this ${f.label.toLowerCase()}.`]));
            return json({ success: false, message: 'That would duplicate another registration.', errors: fieldErrors }, 409);
        }
        if (!saved) return json({ success: false, message: 'That registration no longer exists.' }, 404);

        return json({
            success: true,
            row: {
                id: String(saved._id),
                registrationId: saved.registrationId,
                usn: saved.usn || '',
                name: saved.name || '',
                branch: saved.branch || '',
                candidate: saved.candidate || null,
                answers: saved.answers || {},
                createdAt: saved.createdAt,
                editedAt: saved.editedAt || null,
            },
        });
    } catch (error) {
        console.error('[admin/site/processes/:id/registrations/:regId] edit failed:', error);
        return json({ success: false, message: 'Could not save the changes. Please try again.' }, 503);
    }
}
