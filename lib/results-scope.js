// =========================================================================
// Selection results — what a "scope" is, on the database side
// =========================================================================
//
// SERVER ONLY (§8.7). Admin → Selection Results started as the AI Ready
// Engineers page: rounds fixed in code, students from the hostel roster, one
// academic year at a time. It now works for every selection process built in
// Admin → Website as well, and this file is the one place that knows the
// difference. Everything else — lib/selection-results-store.js,
// lib/interview-panels-store.js, the routes and the page — asks for a scope
// and gets back the same handful of things:
//
//   rounds / interviewRound   which lists exist, and which one is scored with stars
//   collection + base         where the results live and the filter for this scope
//   lookup(keys)              who those roll numbers are (identity + results so far)
//   ensure(keys)              make sure each of them has a document to write onto
//
// The two kinds:
//
//   '2026-27'      the hostel roster (vvitu_hostel_roster), unchanged: the
//                  roster's documents already exist, and a roll number on the
//                  roster under another year is reported as "another year".
//   'p-<id>'       a selection process: its stages are the rounds, and the
//                  students are whoever registered on its form. Results go to
//                  vvitu_process_results — one document per student per
//                  process, written the first time the student is put on a
//                  list, with name / branch copied from the registration (and
//                  refreshed on every later write, so a corrected registration
//                  flows through).
//
// Both lay results out as `results.<scope>.{rounds,interview,allocation}`, so
// the store code reads and writes them with the same field paths.

import {
    getHostelRosterCollection, getProcessResultsCollection, getSelectionProcessesCollection,
    getSettingsCollection, getProcessRegistrationsCollection
} from './mongodb';
import {
    SELECTION_ROUNDS, INTERVIEW_ROUND, isValidYear, isValidScope, scopeProcessId, processScope,
    roundsFromSteps, interviewRoundOf, normaliseRoll, isSafeRoundKey, NO_SCORING
} from './selection-results';
import { loadProcessRegistrations } from './process-registrations-store';
import { registrationState } from './process-form-schema';
import { branchFieldOf } from './registration-report';
import { toObjectId } from './catalog-store';

const SCORING_SETTINGS_ID = 'selection-results-scoring';

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// ── Who registered: a process's registrations as roster-like identities ──────

const ROLL_LABEL = /\b(roll|regd|reg\.? ?no|registration (no|number)|hall ?ticket|usn|admission (no|number)|student id)\b/i;
const NAME_LABEL = /\bname\b/i;
const NOT_OWN_NAME = /\b(father|mother|parent|guardian|college|company|team|project)\b/i;
const GENDER_LABEL = /\b(gender|sex)\b/i;

function fieldsOf(fields) {
    return {
        roll: fields.find((f) => f.id === 'roll-number') || fields.find((f) => ROLL_LABEL.test(f.label || '')) || null,
        name: fields.find((f) => f.id === 'full-name') || fields.find((f) => NAME_LABEL.test(f.label || '') && !NOT_OWN_NAME.test(f.label || '')) || null,
        branch: branchFieldOf(fields),
        gender: fields.find((f) => GENDER_LABEL.test(f.label || '')) || null,
    };
}

/**
 * rollKey → { rollKey, rollNo, name, branchCode, gender } for everyone who
 * registered on the process's form. An eligibility form keys on the list's
 * roll-number column; an open form on its roll-number question. A registration
 * without a readable roll number cannot be matched to an uploaded list and is
 * counted in `withoutRoll` so the page can say so.
 */
async function processPopulation(processId, processDoc) {
    const data = await loadProcessRegistrations(processId, { process: processDoc });
    const people = new Map();
    let withoutRoll = 0;
    if (!data) return { people, withoutRoll };
    const f = fieldsOf(data.fields || []);
    const e = data.eligibility;
    const genderColumn = e ? (e.columns || []).find((c) => GENDER_LABEL.test(c)) : null;
    // Oldest first, so a student who registered twice keeps their first record.
    for (const r of [...data.rows].reverse()) {
        const a = r.answers || {};
        const row = r.candidate?.data || {};
        const rawRoll = e ? clean(row[e.usnColumn]) || r.usn : clean(f.roll ? a[f.roll.id] : '');
        const rollKey = normaliseRoll(rawRoll);
        if (!rollKey) { withoutRoll++; continue; }
        if (people.has(rollKey)) continue;
        people.set(rollKey, {
            rollKey,
            rollNo: clean(rawRoll).toUpperCase(),
            name: clean(r.name || (f.name ? a[f.name.id] : '') || (e?.nameColumn ? row[e.nameColumn] : '')).slice(0, 120),
            branchCode: clean(r.branch || (f.branch ? a[f.branch.id] : '') || (e?.branchColumn ? row[e.branchColumn] : '')).slice(0, 60),
            gender: clean((f.gender ? a[f.gender.id] : '') || (genderColumn ? row[genderColumn] : '')).slice(0, 20),
        });
    }
    return { people, withoutRoll };
}

async function scoringChoices() {
    const doc = await (await getSettingsCollection()).findOne({ _id: SCORING_SETTINGS_ID });
    return doc?.byProcess || {};
}

/** Admin's choice of the stage that is scored with stars (or NO_SCORING), per process. */
export async function saveScoringChoice(processId, roundKey) {
    if (roundKey !== NO_SCORING && roundKey !== '' && !isSafeRoundKey(roundKey)) throw new Error('Bad stage.');
    const settings = await getSettingsCollection();
    const update = roundKey === ''
        ? { $unset: { [`byProcess.${processId}`]: '' } }
        : { $set: { [`byProcess.${processId}`]: roundKey } };
    await settings.updateOne({ _id: SCORING_SETTINGS_ID }, update, { upsert: true });
}

// ── Resolving a scope ───────────────────────────────────────────────────────

function withRounds(ctx) {
    const keys = ctx.rounds.map((r) => r.key);
    ctx.roundByKey = (key) => ctx.rounds.find((r) => r.key === key) || null;
    ctx.previousRound = (key) => {
        const i = keys.indexOf(key);
        return i > 0 ? ctx.rounds[i - 1] : null;
    };
    return ctx;
}

async function rosterScope(year) {
    const collection = await getHostelRosterCollection();
    return withRounds({
        scope: year,
        kind: 'roster',
        label: `AI Ready Engineers · ${year}`,
        populationLabel: `${year} hostel roster`,
        collection,
        base: { academicYear: year },
        rounds: SELECTION_ROUNDS,
        interviewRound: INTERVIEW_ROUND,
        scoringChoice: null,
        isOtherScope: (doc) => doc.academicYear !== year,
        populationCount: () => collection.countDocuments({ academicYear: year }),
        withoutRoll: async () => 0,
        lookup: (keys, projection) =>
            keys.length ? collection.find({ rollKey: { $in: keys } }, { projection: { ...projection, academicYear: 1 } }).toArray() : [],
        // The roster's documents already exist; nothing to create.
        ensure: async () => {},
    });
}

async function processScopeCtx(scope) {
    const processId = scopeProcessId(scope);
    const _id = toObjectId(processId);
    if (!_id) return null;
    const process = await (await getSelectionProcessesCollection()).findOne(
        { _id },
        { projection: { name: 1, key: 1, steps: 1, registration: 1, visible: 1, unpublished: 1 } }
    );
    if (!process) return null;
    const [collection, choices] = await Promise.all([getProcessResultsCollection(), scoringChoices()]);
    const rounds = roundsFromSteps(process.steps);
    const base = { scope };

    // Read once per request, and only when something needs it.
    let population = null;
    const getPopulation = async () => (population ||= await processPopulation(processId, process));

    const ctx = withRounds({
        scope,
        kind: 'process',
        processId,
        label: process.name,
        populationLabel: `students registered for ${process.name}`,
        collection,
        base,
        rounds,
        interviewRound: interviewRoundOf(rounds, choices[processId]),
        scoringChoice: choices[processId] || null,
        isOtherScope: () => false,
        populationCount: async () => (await getPopulation()).people.size,
        lookup: async (keys, projection) => {
            if (!keys.length) return [];
            const { people } = await getPopulation();
            const existing = await collection.find({ ...base, rollKey: { $in: keys } }, { projection }).toArray();
            const byKey = new Map(existing.map((d) => [d.rollKey, d]));
            const out = [];
            for (const key of keys) {
                const who = people.get(key);
                const doc = byKey.get(key);
                // Registration first for identity (it may have been corrected), the
                // results document for everything recorded so far.
                if (who || doc) out.push({ ...(doc || {}), ...(who || {}), results: doc?.results || {} });
            }
            return out;
        },
        ensure: async (keys) => {
            const { people } = await getPopulation();
            const ops = keys
                .filter((k) => people.has(k))
                .map((k) => ({
                    updateOne: {
                        filter: { ...base, rollKey: k },
                        update: { $set: { ...people.get(k), processId }, $setOnInsert: { createdAt: new Date() } },
                        upsert: true,
                    },
                }));
            for (let i = 0; i < ops.length; i += 1000) await collection.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
        },
    });
    ctx.withoutRoll = async () => (await getPopulation()).withoutRoll;
    return ctx;
}

/** The scope's context, or null for a malformed scope or a process that no longer exists. */
export async function resolveScope(scope) {
    if (!isValidScope(scope)) return null;
    return isValidYear(scope) ? rosterScope(scope) : processScopeCtx(scope);
}

/**
 * Everything the page's picker offers, in order: the hostel roster's academic
 * years (newest first), then every selection process in the admin's order.
 *
 * A process can be picked when it has a registration form, or once had one and
 * kept its registrations — results are matched against who registered. The
 * rest are listed but disabled, with the reason, so nobody wonders where a
 * process went.
 */
export async function listScopes() {
    const roster = await getHostelRosterCollection();
    const years = (await roster.distinct('academicYear')).filter(isValidYear).sort().reverse();

    const processes = await (await getSelectionProcessesCollection())
        .find({}, { projection: { name: 1, steps: 1, registration: 1, visible: 1, unpublished: 1, order: 1 } })
        .sort({ order: 1 })
        .toArray();
    const regs = await getProcessRegistrationsCollection();
    const counts = new Map(
        (await regs.aggregate([{ $group: { _id: '$processId', n: { $sum: 1 } } }]).toArray()).map((c) => [c._id, c.n])
    );
    const results = await getProcessResultsCollection();
    const listed = new Map(
        (await results.aggregate([{ $group: { _id: '$scope', n: { $sum: 1 } } }]).toArray()).map((c) => [c._id, c.n])
    );

    const now = new Date();
    return [
        ...years.map((y) => ({
            key: y,
            kind: 'roster',
            label: 'AI Ready Engineers',
            sub: `${y} · hostel roster`,
            state: 'roster',
            stages: SELECTION_ROUNDS.length,
            selectable: true,
        })),
        ...processes.map((p) => {
            const id = String(p._id);
            const state = registrationState(p.registration, now);
            const registered = counts.get(id) || 0;
            const stages = roundsFromSteps(p.steps).length;
            const selectable = (state !== 'off' || registered > 0) && stages > 0;
            return {
                key: processScope(id),
                kind: 'process',
                label: clean(p.name) || 'Untitled process',
                sub: p.unpublished ? 'Not published yet' : p.visible === false ? 'Hidden on the website' : 'On the website',
                // open / hold / closed / off — the registration form's state right now.
                state,
                registered,
                onLists: listed.get(processScope(id)) || 0,
                stages,
                selectable,
                reason: selectable ? '' : !stages ? 'No stages yet' : 'No registration form — results are matched to registered students',
            };
        }),
    ];
}

export { NO_SCORING };
