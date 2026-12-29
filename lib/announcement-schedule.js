// Announcement scheduling — PURE (no database), shared by the admin form, the
// admin APIs and the public /api/announcements/active.
//
// An announcement's state is never stored, it is worked out from three fields,
// so it changes at exactly the right moment with no background job:
//   isActive  the admin's on/off switch (Take down / Reactivate)
//   startsAt  when it goes live (null → as soon as it is published)
//   endsAt    when it comes down by itself (null → stays until taken down)
//
//   off        isActive false
//   scheduled  on, startsAt still ahead
//   live       on, started, not yet ended
//   ended      on, endsAt passed
//
// `position` orders the carousel (lower first; newest first within equal).
// Times are entered and shown in IST — the college's clock — whatever the
// admin's machine says (CLAUDE.md §8.8: Vercel runs in UTC).

export const IST_OFFSET_MIN = 330;
const IST_MS = IST_OFFSET_MIN * 60 * 1000;

export const CAROUSEL_SORT = { position: 1, createdAt: -1 };

const toDate = (v) => (v ? new Date(v) : null);

/** 'off' | 'scheduled' | 'live' | 'ended'. */
export function annStatus(doc, now = new Date()) {
    if (!doc?.isActive) return 'off';
    const start = toDate(doc.startsAt);
    const end = toDate(doc.endsAt);
    if (end && end <= now) return 'ended';
    if (start && start > now) return 'scheduled';
    return 'live';
}

const noStart = (now) => ({ $or: [{ startsAt: null }, { startsAt: { $exists: false } }, { startsAt: { $lte: now } }] });
const notEnded = (now) => ({ $or: [{ endsAt: null }, { endsAt: { $exists: false } }, { endsAt: { $gt: now } }] });

/** Mongo filter: what visitors see right now. */
export const liveFilter = (now = new Date()) => ({ isActive: true, $and: [noStart(now), notEnded(now)] });

/** Mongo filter: live + scheduled — the carousel's queue, which `position` orders. */
export const queueFilter = (now = new Date()) => ({ isActive: true, ...notEnded(now) });

/**
 * A time from the form: an ISO string (the form sends IST with +05:30).
 * Returns { date } (null when empty) or { error }.
 */
export function parseWhen(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return { date: null };
    const d = new Date(String(raw));
    if (Number.isNaN(d.getTime())) return { error: 'Please pick a valid date and time.' };
    return { date: d };
}

/** { date: 'YYYY-MM-DD', time: 'HH:mm' } in IST, for the form's inputs. */
export function toISTInputs(value) {
    const d = toDate(value);
    if (!d || Number.isNaN(d.getTime())) return { date: '', time: '' };
    const iso = new Date(d.getTime() + IST_MS).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** The form's IST date + time → an ISO string ('' when either is missing). */
export function fromISTInputs(date, time) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) return '';
    return `${date}T${time}:00+05:30`;
}

/** "Mon, 4 Jan 2027, 9:00 AM" in IST. */
export function formatIST(value) {
    const d = toDate(value);
    if (!d) return '';
    return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** "in 3 days" / "in 2 h 15 min" / "in 4 min" — how long until `value`. */
export function untilText(value, now = new Date()) {
    const d = toDate(value);
    if (!d) return '';
    let s = Math.round((d - now) / 1000);
    if (s <= 0) return 'now';
    const days = Math.floor(s / 86400); s -= days * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.max(1, Math.ceil(s / 60));
    if (days >= 2) return `in ${days} days`;
    if (days === 1) return h ? `in 1 day ${h} h` : 'in 1 day';
    if (h) return `in ${h} h${m && m < 60 ? ` ${m} min` : ''}`;
    return `in ${m} min`;
}

/** Quick picks for the scheduler, LinkedIn-style, as IST form inputs. */
export function quickPicks(now = new Date()) {
    const ist = new Date(now.getTime() + IST_MS); // IST wall clock, read with getUTC*
    const at = (daysAhead, hour, minute = 0) => {
        const t = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysAhead, hour, minute));
        return { date: t.toISOString().slice(0, 10), time: t.toISOString().slice(11, 16) };
    };
    const inHour = new Date(ist.getTime() + 60 * 60 * 1000);
    inHour.setUTCMinutes(Math.ceil(inHour.getUTCMinutes() / 15) * 15, 0, 0);
    const toMonday = ((8 - ist.getUTCDay()) % 7) || 7;
    const picks = [
        { key: 'hour', label: 'In 1 hour', ...{ date: inHour.toISOString().slice(0, 10), time: inHour.toISOString().slice(11, 16) } },
        { key: 'tomorrow', label: 'Tomorrow, 9:00 AM', ...at(1, 9) },
        { key: 'evening', label: 'Today, 6:00 PM', ...at(0, 18) },
        { key: 'monday', label: 'Next Monday, 9:00 AM', ...at(toMonday, 9) },
    ];
    // "Today, 6 PM" only while it is still ahead.
    return picks.filter((p) => new Date(fromISTInputs(p.date, p.time)) > now);
}
