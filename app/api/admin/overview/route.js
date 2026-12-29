import { NextResponse } from 'next/server';
import { isAuthenticated } from '../../../../lib/dashboard-auth';
import { getRegistrationsCollection, getAnnouncementsCollection, getSelectionProcessesCollection, getProcessRegistrationsCollection } from '../../../../lib/mongodb';
import { registrationState } from '../../../../lib/process-form-schema';
import { liveFilter, CAROUSEL_SORT } from '../../../../lib/announcement-schedule';
import { startOfISTDay } from '../../../../lib/analytics-range';
import { REGISTRATION_PROGRAMS, ROSTER_ELIGIBILITY, buildIntakeView } from '../../../../lib/registration-schema';
import { getIntakeStatusMap } from '../../../../lib/catalog-store';
import { eligibleRoster } from '../../../../lib/registration-eligibility';
import { listPrograms, programStats } from '../../../../lib/coding-profiles/program-store';
import { listScopes, yearSummary } from '../../../../lib/selection-results-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The admin landing page's module cards, in one round trip: headline
 * registration figures and the open intake, the coding programs with their latest
 * capture, whichever announcement is live, and how far the AI Ready selection
 * has got. Each block fails soft so one slow
 * collection never blanks the whole page.
 */
export async function GET(request) {
    if (!isAuthenticated(request)) {
        return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const now = new Date();
    const todayStart = startOfISTDay(now);
    const weekStart = new Date(todayStart.getTime() - 6 * 24 * 60 * 60 * 1000);
    // Open/closed comes from Admin → Programs & Courses (withIntakeStatus).
    const open = buildIntakeView(await getIntakeStatusMap()).programs.find((p) => p.open) || null;

    const registrations = (async () => {
        const collection = await getRegistrationsCollection();
        const [total, today, week, openCount, roster] = await Promise.all([
            collection.countDocuments({}),
            collection.countDocuments({ createdAt: { $gte: todayStart } }),
            collection.countDocuments({ createdAt: { $gte: weekStart } }),
            open ? collection.countDocuments({ programCode: open.code }) : 0,
            open?.eligibility === ROSTER_ELIGIBILITY ? eligibleRoster().catch(() => []) : []
        ]);
        return {
            total,
            today,
            week,
            programs: REGISTRATION_PROGRAMS.length,
            openIntake: open
                ? { key: open.key, name: open.programName, registered: openCount, eligible: roster.length || null }
                : null
        };
    })();

    const coding = (async () => {
        const [programs, stats] = await Promise.all([listPrograms(), programStats()]);
        const rows = programs.map((p) => {
            const capture = stats.captures.get(p.code) || null;
            return { code: p.code, name: p.name, students: stats.students.get(p.code) || 0, capturedAt: capture?.capturedAt || null };
        });
        const latest = rows.reduce((a, r) => (r.capturedAt && (!a || new Date(r.capturedAt) > new Date(a)) ? r.capturedAt : a), null);
        return {
            programs: rows,
            programCount: rows.length,
            students: rows.reduce((n, r) => n + r.students, 0),
            latestCapture: latest
        };
    })();

    const announcements = (async () => {
        const collection = await getAnnouncementsCollection();
        const [live, total, liveCount, scheduledCount] = await Promise.all([
            collection.findOne(liveFilter(now), { projection: { _id: 1, title: 1, exclusiveFor: 1, createdAt: 1 }, sort: CAROUSEL_SORT }),
            collection.countDocuments({}),
            collection.countDocuments(liveFilter(now)),
            collection.countDocuments({ isActive: true, startsAt: { $gt: now } })
        ]);
        return {
            total,
            liveCount,
            scheduledCount,
            live: live ? { id: String(live._id), title: live.title || null, exclusiveFor: live.exclusiveFor || null, createdAt: live.createdAt } : null
        };
    })();

    // Selection Results: the process being worked on — the first one taking
    // registrations that already has lists, else any with lists, else the newest
    // roster year — its furthest round with a list, and how far scoring has got.
    const selection = (async () => {
        const scopes = (await listScopes()).filter((x) => x.selectable);
        const withLists = scopes.filter((x) => x.kind === 'process' && x.onLists > 0);
        const pick =
            withLists.find((x) => x.state === 'open' || x.state === 'hold') ||
            withLists[0] ||
            scopes.find((x) => x.kind === 'roster') ||
            scopes[0];
        if (!pick) return { year: null, processes: 0 };
        const summary = await yearSummary(pick.key);
        const reached = [...summary.rounds].reverse().find((r) => r.count > 0) || null;
        return {
            year: pick.key,
            label: pick.kind === 'roster' ? `AI Ready · ${pick.key}` : pick.label,
            processes: scopes.filter((x) => x.kind === 'process').length,
            stage: reached ? { key: reached.key, label: summary.roundDefs.find((r) => r.key === reached.key).short, count: reached.count } : null,
            interview: summary.interview
        };
    })();

    // Selection processes' own registration forms (Admin → Website → Selection
    // Process): headline counts, and the process taking the most right now.
    const processes = (async () => {
        const [docs, regs] = await Promise.all([getSelectionProcessesCollection(), getProcessRegistrationsCollection()]);
        const [list, total, today, week, perProcess] = await Promise.all([
            docs.find({}, { projection: { name: 1, registration: 1, visible: 1, unpublished: 1 } }).toArray(),
            regs.countDocuments({}),
            regs.countDocuments({ createdAt: { $gte: todayStart } }),
            regs.countDocuments({ createdAt: { $gte: weekStart } }),
            regs.aggregate([{ $group: { _id: '$processId', n: { $sum: 1 } } }, { $sort: { n: -1 } }]).toArray()
        ]);
        const withForm = list.filter((d) => registrationState(d.registration, now) !== 'off');
        const open = withForm.filter((d) => registrationState(d.registration, now) === 'open' && d.visible !== false && !d.unpublished);
        const top = perProcess[0] ? list.find((d) => String(d._id) === perProcess[0]._id) : null;
        return {
            total,
            today,
            week,
            withForm: withForm.length,
            open: open.length,
            top: top ? { name: top.name, registered: perProcess[0].n } : null
        };
    })();

    const settle = (promise, label) =>
        promise.catch((error) => {
            console.error(`[admin/overview] ${label} failed:`, error);
            return null;
        });

    const [reg, cod, ann, sel, proc] = await Promise.all([
        settle(registrations, 'registrations'),
        settle(coding, 'coding'),
        settle(announcements, 'announcements'),
        settle(selection, 'selection'),
        settle(processes, 'processes')
    ]);

    return NextResponse.json({
        success: true,
        generatedAt: now.toISOString(),
        registrations: reg,
        coding: cod,
        announcements: ann,
        selection: sel,
        processes: proc
    });
}
