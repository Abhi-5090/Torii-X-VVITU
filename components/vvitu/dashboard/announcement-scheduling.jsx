'use client';

import { useEffect, useMemo, useState } from 'react';
import AnnouncementModal from '../announcement-modal';
import { annStatus, fromISTInputs, toISTInputs, formatIST, untilText, quickPicks } from '../../../lib/announcement-schedule';

// Admin → Announcements: the pieces shared by "New Announcement" and the list —
// the LinkedIn-style scheduler, the poster shrinker, and the preview.

// ── Any image size ──────────────────────────────────────────────────────────
// A phone photo can be 12MB+ and 4000px+, and Vercel refuses request bodies
// over ~4.5MB. So the browser shrinks anything big before it is sent: long
// edge 2400px, JPEG. The server re-encodes again (2000px) — this step only
// makes sure any image the admin picks can be uploaded at all.
const SHRINK_OVER_BYTES = 3 * 1024 * 1024;
const MAX_EDGE = 2400;
export const MAX_PICK_BYTES = 60 * 1024 * 1024;

/** A picked image → { file (upload-ready), width, height }. */
export async function prepareImage(file) {
    let bitmap;
    try {
        bitmap = await createImageBitmap(file);
    } catch {
        // Not decodable here (unusual format) — send as is; the server decides.
        return { file, width: 0, height: 0 };
    }
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    if (file.size <= SHRINK_OVER_BYTES && scale === 1) { bitmap.close?.(); return { file, width, height }; }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // a transparent PNG becomes white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) return { file, width, height };
    const name = (file.name || 'poster').replace(/\.[^.]+$/, '') + '.jpg';
    return { file: new File([blob], name, { type: 'image/jpeg' }), width: canvas.width, height: canvas.height };
}

// ── Status ──────────────────────────────────────────────────────────────────
export const STATUS_LABEL = { live: 'Live', scheduled: 'Scheduled', ended: 'Ended', off: 'Taken down' };

export function StatusPill({ a, now }) {
    const st = annStatus(a, now);
    return <span className={`ann-status-pill is-${st}`}><i aria-hidden="true" />{STATUS_LABEL[st]}</span>;
}

/** One line under a card: when it goes live / ends, in IST. */
export function whenLine(a, now = new Date()) {
    const st = annStatus(a, now);
    if (st === 'scheduled') return `Goes live ${formatIST(a.startsAt)} · ${untilText(a.startsAt, now)}`;
    if (st === 'live') return a.endsAt ? `Live · ends ${formatIST(a.endsAt)} (${untilText(a.endsAt, now)})` : `Live since ${formatIST(a.startsAt || a.createdAt)}`;
    if (st === 'ended') return `Ended ${formatIST(a.endsAt)}`;
    return `Published ${formatIST(a.createdAt)}`;
}

/** Re-render every 30 s, so countdowns stay current and a scheduled one flips to Live on time. */
export function useNow(ms = 30000) {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const t = window.setInterval(() => setNow(new Date()), ms);
        return () => window.clearInterval(t);
    }, [ms]);
    return now;
}

// ── The scheduler ───────────────────────────────────────────────────────────
// value: { mode: 'now' | 'schedule', startDate, startTime, ending: bool, endDate, endTime }
export const EMPTY_WHEN = { mode: 'now', startDate: '', startTime: '', ending: false, endDate: '', endTime: '' };

export const whenToPayload = (w) => ({
    startsAt: w.mode === 'schedule' ? fromISTInputs(w.startDate, w.startTime) : '',
    endsAt: w.ending ? fromISTInputs(w.endDate, w.endTime) : '',
});

/** Problems the server would also report, shown before sending. */
export function whenErrors(w, now = new Date()) {
    const e = {};
    const { startsAt, endsAt } = whenToPayload(w);
    if (w.mode === 'schedule') {
        if (!startsAt) e.startsAt = 'Pick the date and the time it should go live.';
        else if (new Date(startsAt) <= now) e.startsAt = 'That time has already passed — pick a time in the future.';
    }
    if (w.ending) {
        if (!endsAt) e.endsAt = 'Pick the date and the time it should come down.';
        else if (new Date(endsAt) <= (startsAt ? new Date(startsAt) : now)) e.endsAt = 'The end time must be after it goes live.';
    }
    return e;
}

export function ScheduleFields({ value, onChange, errors = {}, idPrefix = 'ann-when', allowNow = true }) {
    const now = useNow(60000);
    const picks = useMemo(() => quickPicks(now), [now]);
    const set = (patch) => onChange({ ...value, ...patch });
    const startsAt = fromISTInputs(value.startDate, value.startTime);
    const endsAt = fromISTInputs(value.endDate, value.endTime);
    const today = toISTInputs(now).date;
    return (
        <div className="ann-when">
            {allowNow && (
                <div className="ann-when-mode" role="radiogroup" aria-label="When to publish">
                    {[['now', 'Publish now'], ['schedule', 'Schedule']].map(([k, label]) => (
                        <button key={k} type="button" role="radio" aria-checked={value.mode === k} className={value.mode === k ? 'is-active' : ''} onClick={() => set({ mode: k, ...(k === 'schedule' && !value.startDate && picks[1] ? { startDate: picks[1].date, startTime: picks[1].time } : {}) })}>
                            {k === 'now'
                                ? <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z" /></svg>
                                : <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>}
                            {label}
                        </button>
                    ))}
                </div>
            )}

            {value.mode === 'schedule' && (
                <div className="ann-when-box">
                    <div className="ann-when-picks" aria-label="Quick picks">
                        {picks.map((p) => (
                            <button key={p.key} type="button" className={`ann-when-pick${value.startDate === p.date && value.startTime === p.time ? ' is-active' : ''}`} onClick={() => set({ startDate: p.date, startTime: p.time })}>{p.label}</button>
                        ))}
                    </div>
                    <div className="ann-when-row">
                        <label className="ann-when-input">
                            <span>Date</span>
                            <input id={`${idPrefix}-sd`} type="date" min={today} value={value.startDate} onChange={(e) => set({ startDate: e.target.value })} />
                        </label>
                        <label className="ann-when-input">
                            <span>Time (IST)</span>
                            <input id={`${idPrefix}-st`} type="time" step={300} value={value.startTime} onChange={(e) => set({ startTime: e.target.value })} />
                        </label>
                    </div>
                    {startsAt && !errors.startsAt && new Date(startsAt) > now && (
                        <p className="ann-when-summary">Goes live <strong>{formatIST(startsAt)}</strong> IST · {untilText(startsAt, now)}</p>
                    )}
                    {errors.startsAt && <span className="ann-error">{errors.startsAt}</span>}
                </div>
            )}

            <label className="ann-switch-row ann-when-end-toggle">
                <button type="button" role="switch" aria-checked={value.ending} className={`ann-switch ${value.ending ? 'is-on' : ''}`} onClick={() => set({ ending: !value.ending })}><span /></button>
                <span>{value.ending ? 'Takes itself down at:' : 'Take it down automatically at a set time (optional)'}</span>
            </label>
            {value.ending && (
                <div className="ann-when-box">
                    <div className="ann-when-row">
                        <label className="ann-when-input">
                            <span>Date</span>
                            <input id={`${idPrefix}-ed`} type="date" min={value.startDate || today} value={value.endDate} onChange={(e) => set({ endDate: e.target.value })} />
                        </label>
                        <label className="ann-when-input">
                            <span>Time (IST)</span>
                            <input id={`${idPrefix}-et`} type="time" step={300} value={value.endTime} onChange={(e) => set({ endTime: e.target.value })} />
                        </label>
                    </div>
                    {endsAt && !errors.endsAt && <p className="ann-when-summary">Comes down <strong>{formatIST(endsAt)}</strong> IST</p>}
                    {errors.endsAt && <span className="ann-error">{errors.endsAt}</span>}
                </div>
            )}
        </div>
    );
}

// ── Preview ─────────────────────────────────────────────────────────────────

/** A stored announcement → the shape the website's pop-up reads. */
export const toSiteAnnouncement = (a) => ({
    id: a._id,
    image: `/api/announcements/image/${a._id}?v=${Date.parse(a.updatedAt || a.createdAt) || 0}`,
    mobileImage: a.hasMobile && a.mobileEnabled !== false ? `/api/announcements/image/${a._id}?variant=mobile&v=${a.mobileVersion || Date.parse(a.updatedAt || a.createdAt) || 0}` : null,
    ratio: a.width && a.height ? a.width / a.height : null,
    mobileRatio: a.mobileWidth && a.mobileHeight ? a.mobileWidth / a.mobileHeight : null,
    exclusiveFor: a.exclusiveFor || null,
    title: a.title || null,
    note: a.note || null,
});

/**
 * What visitors would see at moment `at`: every announcement live then, in
 * the carousel's order, with an optional `draft` placed at `position`.
 */
export function previewList(history, { at = new Date(), draft = null, position = 0 } = {}) {
    const showing = history
        .filter((a) => annStatus(a, at) === 'live')
        .sort((x, y) => (x.position ?? 0) - (y.position ?? 0) || new Date(y.createdAt) - new Date(x.createdAt))
        .map(toSiteAnnouncement);
    if (draft) showing.splice(Math.max(0, Math.min(position, showing.length)), 0, draft);
    return showing;
}

/** The website's own pop-up, over the admin, with a strip saying it is a preview. */
export function AnnouncementPreview({ list, caption, onClose }) {
    return (
        <>
            <div className="ann-preview-strip" role="note">
                <strong>Preview</strong>
                <span>{caption}</span>
                <button type="button" onClick={onClose}>Close preview</button>
            </div>
            <AnnouncementModal isOpen announcements={list} onClose={onClose} onJoinCommunity={onClose} />
        </>
    );
}
