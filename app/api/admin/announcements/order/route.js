import { NextResponse } from 'next/server';
import { isAuthenticated } from '../../../../../lib/dashboard-auth';
import { saveOrder } from '../../../../../lib/announcements-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The carousel's order: { ids } = every live + scheduled announcement, once, first to last. */
export async function PUT(request) {
    if (!isAuthenticated(request)) return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    let body;
    try { body = await request.json(); } catch { body = null; }
    const ids = Array.isArray(body?.ids) ? body.ids.map(String) : null;
    if (!ids) return NextResponse.json({ success: false, message: 'Invalid order.' }, { status: 400 });
    try {
        const ok = await saveOrder(ids);
        if (!ok) return NextResponse.json({ success: false, message: 'The announcements changed meanwhile — reload and try again.' }, { status: 409 });
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('[admin/announcements/order] failed:', error);
        return NextResponse.json({ success: false, message: 'Could not save the order.' }, { status: 500 });
    }
}
