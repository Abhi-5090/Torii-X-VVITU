// Analytics for selection-process registrations (Admin → Analytics →
// Selection processes, and the Overview card). PURE — it is handed what
// lib/process-registrations-store.js loaded and turns it into figures, so the
// numbers come from exactly the rows the Registrations screen shows.
//
// Two clocks, on purpose (§8.8): every day boundary is an IST calendar day
// (lib/analytics-range.js), because "today" means today in Guntur.
//
// What follows the range and what does not:
//   follows   the trend, the count in range, the answer breakdowns, branches
//   all-time  eligible vs registered — a status ("has this student
//             registered?"), not an event in a period, so a range would only
//             make it wrong

import { CHOICE_TYPES, registrationState } from './process-form-schema';
import { buildReport } from './registration-report';
import { startOfISTDay, addDays, istDayKey, fillDailySeries } from './analytics-range';

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const NO_ANSWER = 'No answer';

/** { name: count } → [{ name, value }], largest first, blanks last. */
const toRows = (map) => [...map.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => (a.name === NO_ANSWER) - (b.name === NO_ANSWER) || b.value - a.value || a.name.localeCompare(b.name));

/**
 * One process's figures.
 *   data     loadProcessRegistrations() output
 *   doc      the process document (name, visible, unpublished, registration…)
 *   range    resolveRange() output
 */
export function processSummary(data, doc, range, now = new Date()) {
    const rows = data?.rows || [];
    const todayStart = startOfISTDay(now);
    const weekStart = addDays(todayStart, -6);
    const at = (r) => new Date(r.createdAt);
    const inRange = rows.filter((r) => (!range.start || at(r) >= range.start) && at(r) <= range.end);

    // The trend: from the first registration (or the range start) to now.
    const dayCounts = new Map();
    inRange.forEach((r) => { const key = istDayKey(at(r)); dayCounts.set(key, (dayCounts.get(key) || 0) + 1); });
    const earliest = inRange.length ? inRange.reduce((m, r) => (at(r) < m ? at(r) : m), at(inRange[0])) : null;
    const seriesStart = range.start || earliest || todayStart;
    const timeSeries = inRange.length || range.start ? fillDailySeries(dayCounts, seriesStart, now) : [];

    // Eligible vs registered (all-time) and the branch split (in range).
    const report = buildReport(data);
    const rangeReport = buildReport({ ...data, rows: inRange });
    const eligibility = data?.mode === 'eligibility';
    // Eligibility forms only: each branch's eligible count against who registered.
    const branches = eligibility
        ? report.branches.filter((b) => b.eligible).map((b) => ({ name: b.name, eligible: b.eligible, registered: b.registered }))
        : [];
    const byBranch = rangeReport.branches.filter((b) => b.registered + b.extra > 0).map((b) => ({ name: b.name, value: b.registered + b.extra }));

    // A chart per choice question (select / radio / checkboxes), over the range.
    const fields = (doc?.registration?.fields || [])
        .filter((f) => CHOICE_TYPES.includes(f.type))
        .map((f) => {
            const counts = new Map((f.options || []).map((o) => [o, 0]));
            inRange.forEach((r) => {
                const v = r.answers?.[f.id];
                const picked = Array.isArray(v) ? v : [v];
                const real = picked.map(clean).filter(Boolean);
                if (!real.length) { counts.set(NO_ANSWER, (counts.get(NO_ANSWER) || 0) + 1); return; }
                real.forEach((o) => counts.set(o, (counts.get(o) || 0) + 1));
            });
            return { id: f.id, label: f.label, type: f.type, data: toRows(counts).filter((x) => x.value > 0 || (f.options || []).includes(x.name)) };
        });

    const reg = doc?.registration || {};
    return {
        id: data?.process?.id || String(doc?._id || ''),
        key: doc?.key || '',
        name: doc?.name || data?.process?.name || 'Process',
        subtitle: doc?.subtitle || '',
        onSite: doc?.visible !== false && !doc?.unpublished,
        state: registrationState(reg, now),
        mode: eligibility ? 'eligibility' : 'open',
        total: rows.length,
        inRange: inRange.length,
        today: rows.filter((r) => at(r) >= todayStart).length,
        week: rows.filter((r) => at(r) >= weekStart).length,
        eligible: eligibility ? report.totals.eligible : 0,
        registeredOnList: eligibility ? report.totals.registered : 0,
        notOnList: eligibility ? report.totals.extra : 0,
        rate: eligibility ? report.totals.rate : 0,
        timeSeries,
        branches,
        byBranch,
        fields,
        lastAt: rows.length ? rows.reduce((m, r) => (at(r) > m ? at(r) : m), at(rows[0])).toISOString() : null,
        truncated: Boolean(data?.truncated),
    };
}

/** Totals across processes, for the "All processes" view and the Overview card. */
export function processTotals(summaries) {
    return summaries.reduce((t, p) => ({
        processes: t.processes + 1,
        total: t.total + p.total,
        inRange: t.inRange + p.inRange,
        today: t.today + p.today,
        week: t.week + p.week,
        open: t.open + (p.state === 'open' ? 1 : 0),
    }), { processes: 0, total: 0, inRange: 0, today: 0, week: 0, open: 0 });
}
