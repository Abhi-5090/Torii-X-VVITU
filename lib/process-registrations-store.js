// A selection process's registrations, read once for both places that show
// them: Admin → Website → Selection Process → Registrations (and its Excel),
// and Admin → Analytics → Selection processes. SERVER ONLY (§8.7).
//
// Moved here from the registrations route unchanged, so the two screens can
// never disagree about who registered or who was eligible.

import { getSelectionProcessesCollection, getProcessRegistrationsCollection } from './mongodb';
import { toObjectId } from './catalog-store';
import { listRows } from './eligibility-store';
import { branchFieldOf } from './registration-report';

export const MAX_ROWS = 20000;

/**
 * The form's questions as they stand, then any answer a student sent under a
 * question that has since been removed (so nothing they sent is lost).
 */
function questionColumns(fields, rows) {
    const cols = fields.map((f) => ({ id: f.id, label: f.label, type: f.type, removed: false }));
    const known = new Set(cols.map((c) => c.id));
    for (const r of rows) {
        for (const id of Object.keys(r.answers || {})) {
            if (!known.has(id)) { known.add(id); cols.push({ id, label: `${id} (removed question)`, type: 'text', removed: true }); }
        }
    }
    return cols;
}

/** Everything the admin's Registrations screen needs (and the Excel is built from). */
export async function loadProcessRegistrations(processId, { process: known = null } = {}) {
    const _id = toObjectId(processId);
    if (!_id) return null;
    // `known`: the caller already has the process document (Analytics reads them all at once).
    const process = known || await (await getSelectionProcessesCollection()).findOne({ _id }, { projection: { name: 1, key: 1, registration: 1 } });
    if (!process) return null;
    const reg = process.registration || {};
    const rows = await (await getProcessRegistrationsCollection())
        .find({ processId }, { projection: { uniqueKeys: 0 } })
        .sort({ createdAt: -1 })
        .limit(MAX_ROWS)
        .toArray();
    const eligibility = reg.access === 'eligibility' && reg.eligibility?.listId ? reg.eligibility : null;
    const candidates = eligibility ? await listRows(eligibility.listId) : [];
    const fields = reg.fields || [];
    return {
        success: true,
        process: { id: processId, name: process.name, key: process.key },
        mode: eligibility ? 'eligibility' : 'open',
        eligibility: eligibility ? {
            fileName: eligibility.fileName,
            columns: eligibility.columns || [],
            usnColumn: eligibility.usnColumn,
            nameColumn: eligibility.nameColumn || '',
            branchColumn: eligibility.branchColumn || '',
        } : null,
        candidates,
        branchFieldId: eligibility ? null : branchFieldOf(fields)?.id || null,
        questions: questionColumns(fields, rows),
        // The form's questions in full, for Registrations → Edit (same inputs and rules as the form).
        fields: fields.map(({ id, label, type, required, options, min, max }) => ({ id, label, type, required: Boolean(required), options: options || [], min: min ?? null, max: max ?? null })),
        rows: rows.map((r) => ({
            id: String(r._id),
            registrationId: r.registrationId,
            usn: r.usn || '',
            name: r.name || '',
            branch: r.branch || '',
            candidate: r.candidate || null,
            answers: r.answers || {},
            createdAt: r.createdAt,
            // Corrected by an admin (Registrations → Edit), if ever.
            editedAt: r.editedAt || null,
        })),
        truncated: rows.length === MAX_ROWS,
    };
}

