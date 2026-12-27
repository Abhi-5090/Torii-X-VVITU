import { NextResponse } from 'next/server';
import { isAuthenticated } from '../../../../../lib/dashboard-auth';
import { getSelectionProcessesCollection, getProcessRegistrationsCollection } from '../../../../../lib/mongodb';
import { resolveRange, startOfISTDay, fillDailySeries } from '../../../../../lib/analytics-range';
import { loadProcessRegistrations } from '../../../../../lib/process-registrations-store';
import { processSummary, processTotals } from '../../../../../lib/process-analytics';

// Admin → Analytics → Selection processes: registrations for every selection
// process's own form (vvitu_process_registrations) — separate from the
// programme intake that /api/admin/registrations/stats covers, because the
// two collect different things (a process's questions are built per process).
//
// ?range=all|today|7d|30d, IST days like the programme analytics.
// A process is listed when its registration form has ever been switched on or
// it holds registrations — a process that never took any has nothing to chart.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
    if (!isAuthenticated(request)) return reply({ success: false, message: 'Unauthorized' }, 401);
    const now = new Date();
    const range = resolveRange(request.nextUrl.searchParams.get('range'), now);
    try {
        const [docs, counted] = await Promise.all([
            getSelectionProcessesCollection().then((c) => c.find({}, { projection: { name: 1, key: 1, subtitle: 1, visible: 1, unpublished: 1, registration: 1, order: 1 } }).sort({ order: 1 }).toArray()),
            getProcessRegistrationsCollection().then((c) => c.distinct('processId')),
        ]);
        const withRows = new Set(counted);
        const relevant = docs.filter((d) => d.registration?.enabled || withRows.has(String(d._id)));

        const processes = [];
        for (const doc of relevant) {
            const id = String(doc._id);
            const data = await loadProcessRegistrations(id, { process: doc });
            if (data) processes.push(processSummary(data, doc, range, now));
        }

        // "All processes": the daily series added up, and each process's share.
        const sums = new Map();
        processes.forEach((p) => p.timeSeries.forEach((d) => sums.set(d.date, (sums.get(d.date) || 0) + d.count)));
        const firstDay = [...sums.keys()].sort()[0];
        const seriesStart = range.start || (firstDay ? new Date(`${firstDay}T00:00:00+05:30`) : startOfISTDay(now));
        const timeSeries = sums.size || range.start ? fillDailySeries(sums, seriesStart, now) : [];

        return reply({
            success: true,
            generatedAt: now.toISOString(),
            range: range.key,
            totals: processTotals(processes),
            timeSeries,
            byProcess: processes.filter((p) => p.inRange > 0).map((p) => ({ name: p.name, value: p.inRange })),
            processes,
        });
    } catch (error) {
        console.error('[admin/registrations/processes] failed:', error);
        return reply({ success: false, message: 'Could not load the selection-process analytics. Please try again.' }, 503);
    }
}
