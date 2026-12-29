import { NextResponse } from 'next/server';
import { isAuthenticated } from '../../../../lib/dashboard-auth';
import { isValidScope, isSafeRoundKey, scopeProcessId, NO_SCORING } from '../../../../lib/selection-results';
import { listScopes, yearSummary } from '../../../../lib/selection-results-store';
import { saveScoringChoice } from '../../../../lib/results-scope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The Selection Results page's header: everything results can be recorded for
 * (`scopes` — the hostel roster's academic years, then every selection
 * process), and for the selected one (`?year=` — an academic year or
 * `p-<processId>`, defaulting to the first that can be picked) how many
 * students are on each round's list and how many interviews are scored.
 */
export async function GET(request) {
    if (!isAuthenticated(request)) {
        return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }
    try {
        const scopes = await listScopes();
        const asked = request.nextUrl.searchParams.get('year');
        if (asked && !isValidScope(asked)) {
            return NextResponse.json({ success: false, message: 'Pick a process or an academic year.' }, { status: 400 });
        }
        const pickable = scopes.filter((s) => s.selectable);
        // Unasked, open on what is going on now: a process taking registrations
        // (or about to), else the first that can be picked.
        const ongoing = pickable.find((s) => s.kind === 'process' && (s.state === 'open' || s.state === 'hold'));
        const year = asked && pickable.some((s) => s.key === asked) ? asked : (ongoing || pickable[0])?.key || null;
        const summary = year ? await yearSummary(year) : null;
        // `years` is kept for a tab opened before processes could be picked.
        return NextResponse.json({ success: true, scopes, years: scopes.filter((s) => s.kind === 'roster').map((s) => s.key), year, summary });
    } catch (error) {
        console.error('[admin/selection] summary failed:', error);
        return NextResponse.json({ success: false, message: 'Could not load the selection results.' }, { status: 500 });
    }
}

/**
 * PUT { year: 'p-<id>', interviewRound: '<stage id>' | 'none' | '' } — which of a
 * process's stages is scored with stars ('' = back to the automatic choice, the
 * stage named "interview"). The AI Ready Engineers roster's is fixed.
 */
export async function PUT(request) {
    if (!isAuthenticated(request)) {
        return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }
    const origin = request.headers.get('origin');
    if (origin && new URL(origin).host !== request.headers.get('host')) {
        return NextResponse.json({ success: false, message: 'Bad origin.' }, { status: 403 });
    }
    let body;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ success: false, message: 'Invalid request.' }, { status: 400 });
    }
    const processId = scopeProcessId(String(body?.year || ''));
    const round = String(body?.interviewRound ?? '');
    if (!processId) return NextResponse.json({ success: false, message: 'Only a selection process has a choice of scored stage.' }, { status: 400 });
    if (round && round !== NO_SCORING && !isSafeRoundKey(round)) {
        return NextResponse.json({ success: false, message: 'Pick one of the stages.' }, { status: 400 });
    }
    try {
        await saveScoringChoice(processId, round);
        const summary = await yearSummary(body.year);
        if (round && round !== NO_SCORING && summary.interviewRound !== round) {
            return NextResponse.json({ success: false, message: 'That stage is not in this process.' }, { status: 400 });
        }
        return NextResponse.json({ success: true, summary });
    } catch (error) {
        if (error.gone) return NextResponse.json({ success: false, message: error.message }, { status: 404 });
        console.error('[admin/selection] scoring choice failed:', error);
        return NextResponse.json({ success: false, message: 'Could not save that.' }, { status: 500 });
    }
}
