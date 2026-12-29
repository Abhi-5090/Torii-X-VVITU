'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PASSOUT_YEARS, PASSOUT_YEAR_PROGRAM_MAP } from '../../../lib/registration-schema';
import {
    IconMegaphone,
    IconUpload,
    IconTrash,
    IconCheckCircle,
    IconClose,
    IconAlert
} from './dashboard-icons';
import {
    prepareImage, MAX_PICK_BYTES, StatusPill, whenLine, useNow, ScheduleFields, EMPTY_WHEN, whenToPayload, whenErrors,
    previewList, AnnouncementPreview,
} from './announcement-scheduling';
import { annStatus, fromISTInputs, toISTInputs, formatIST } from '../../../lib/announcement-schedule';

// "Exclusively for" is ONLY a label: a ribbon on the poster ("Exclusive for
// 2029 Passouts"). It never limits who sees the announcement — every visitor
// sees every live one. "Everyone" (the default) shows no ribbon. The batches
// come from the same map the registration form uses, so they cannot drift.
const EVERYONE = 'everyone';
const TIER_OPTIONS = PASSOUT_YEARS.map((y) => ({
    value: `${y} Passouts`,
    year: y,
    program: PASSOUT_YEAR_PROGRAM_MAP[y]?.programName || ''
}));

// Any size or shape is accepted: big images are shrunk in the browser before
// upload (announcement-scheduling.jsx prepareImage) and the pop-up fits the
// card to the poster. A second, phone-shaped poster stays optional. The
// templates are only a starting point, not a requirement.
const POSTER_SLOTS = [
    {
        key: 'web',
        field: 'image',
        tab: 'Poster',
        label: 'Poster',
        required: true,
        ratio: '2:3',
        blurb: 'Any size or shape — it is fitted to the pop-up automatically, never cropped. Portrait 3:4 (e.g. 1086 × 1448) fills the card edge to edge.',
        template: '/assets/images/vvitu/project-images/announcements/poster-template-web.png',
        downloadAs: 'VVITU-announcement-template-web-1080x1620.png'
    },
    {
        key: 'mobile',
        field: 'mobileImage',
        tab: 'Phone poster',
        label: 'Phone Poster',
        required: false,
        ratio: '4:5',
        blurb: 'Optional — a different artwork for phones, any size. Phones show the main poster if you skip this.',
        template: '/assets/images/vvitu/project-images/announcements/poster-template-mobile.png',
        downloadAs: 'VVITU-announcement-template-mobile-1080x1350.png'
    }
];

const IconDownloadTemplate = () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
    </svg>
);
const IconMonitor = () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" />
    </svg>
);
const IconPhone = () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18.5h2" />
    </svg>
);
const SLOT_ICONS = { web: IconMonitor, mobile: IconPhone };

const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? `${n}th` : `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`);
const labelOf = (a) => a.title || (a.exclusiveFor ? `For ${a.exclusiveFor}` : `Posted ${formatIST(a.createdAt)}`);

/** Build the URL for a stored poster. The mobile one can be swapped in place,
 *  so it carries a version token to defeat the immutable image cache. */
function posterUrl(ann, variant) {
    const base = `/api/announcements/image/${ann._id}`;
    if (variant !== 'mobile') return base;
    const v = ann.mobileVersion || Date.parse(ann.updatedAt || ann.createdAt) || 0;
    return `${base}?variant=mobile&v=${v}`;
}

// `embedded` renders the manager inline as a page section (the /admin/announcements
// module) instead of as a modal; `initialTab` lets a deep link open on History.
export default function AnnouncementManager({ isOpen = true, onClose, embedded = false, initialTab = 'create' }) {
    const [tab, setTab] = useState(initialTab === 'history' ? 'history' : 'create'); // 'create' | 'history'
    const [posterTab, setPosterTab] = useState('web'); // which poster slot is being edited

    // One entry per poster slot: { file, previewUrl }.
    const [posters, setPosters] = useState({ web: null, mobile: null });
    const [mobileEnabled, setMobileEnabled] = useState(true);

    const [tier, setTier] = useState(EVERYONE);
    const [when, setWhen] = useState(EMPTY_WHEN);
    const [position, setPosition] = useState(0);
    const [preview, setPreview] = useState(null); // { list, caption }
    const [editWhen, setEditWhen] = useState(null); // { id, value, errors } — rescheduling one in the list
    const now = useNow();
    const [title, setTitle] = useState('');
    const [note, setNote] = useState('');
    const [dragOver, setDragOver] = useState(false);
    const [errors, setErrors] = useState({});
    const [submitting, setSubmitting] = useState(false);
    const [banner, setBanner] = useState(null); // { type: 'success'|'error', text }

    const [history, setHistory] = useState([]);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [busyId, setBusyId] = useState(null);
    const [pendingMobileId, setPendingMobileId] = useState(null);

    const fileInputRef = useRef(null);
    const historyFileRef = useRef(null);
    // Previews are object URLs; keeping them in a ref lets the unmount cleanup
    // revoke whatever is live without re-running on every preview change.
    const previewsRef = useRef({ web: '', mobile: '' });

    const activeSlot = useMemo(() => POSTER_SLOTS.find((s) => s.key === posterTab), [posterTab]);

    const loadHistory = useCallback(async () => {
        setLoadingHistory(true);
        try {
            const res = await fetch('/api/admin/announcements', { cache: 'no-store' });
            const json = await res.json();
            if (json.success) setHistory(json.announcements || []);
        } catch { /* silent — history is secondary to the create flow */ }
        setLoadingHistory(false);
    }, []);

    const resetPosters = useCallback(() => {
        Object.values(previewsRef.current).forEach((url) => { if (url) URL.revokeObjectURL(url); });
        previewsRef.current = { web: '', mobile: '' };
        setPosters({ web: null, mobile: null });
        if (fileInputRef.current) fileInputRef.current.value = '';
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        setBanner(null);
        loadHistory();
    }, [isOpen, loadHistory]);

    // Reset the create form fully whenever the panel closes.
    useEffect(() => {
        if (isOpen) return;
        resetPosters();
        setTier(EVERYONE); setTitle(''); setNote(''); setErrors({}); setWhen(EMPTY_WHEN); setPosition(0);
        setTab('create'); setPosterTab('web'); setMobileEnabled(true);
    }, [isOpen, resetPosters]);

    // Revoke any outstanding object URLs when the component itself goes away.
    useEffect(() => () => {
        Object.values(previewsRef.current).forEach((url) => { if (url) URL.revokeObjectURL(url); });
    }, []);

    useEffect(() => {
        if (embedded) return undefined; // a page section has nothing to dismiss
        const onKey = (e) => { if (e.key === 'Escape' && isOpen) onClose?.(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, onClose, embedded]);

    if (!isOpen) return null;

    /** Validate, shrink if big, and stage one image into the given poster slot. */
    const applyFile = async (slotKey, f) => {
        const slot = POSTER_SLOTS.find((s) => s.key === slotKey);
        if (!f || !slot) return false;
        if (!/^image\//.test(f.type)) {
            setErrors((p) => ({ ...p, [slot.field]: 'Please choose an image file (JPG, PNG or WEBP).' }));
            return false;
        }
        if (f.size > MAX_PICK_BYTES) {
            setErrors((p) => ({ ...p, [slot.field]: 'That file is over 60MB — please export a smaller copy.' }));
            return false;
        }
        setErrors((p) => ({ ...p, [slot.field]: undefined }));
        const ready = await prepareImage(f);
        const url = URL.createObjectURL(ready.file);
        if (previewsRef.current[slotKey]) URL.revokeObjectURL(previewsRef.current[slotKey]);
        previewsRef.current[slotKey] = url;
        setPosters((p) => ({ ...p, [slotKey]: { file: ready.file, previewUrl: url, width: ready.width, height: ready.height } }));
        if (slotKey === 'mobile') setMobileEnabled(true);
        return true;
    };

    // The carousel's queue right now (live + scheduled), first to last.
    const queue = history
        .filter((a) => ['live', 'scheduled'].includes(annStatus(a, now)))
        .sort((x, y) => (x.position ?? 0) - (y.position ?? 0) || new Date(y.createdAt) - new Date(x.createdAt));

    /** The draft as the website's pop-up would show it. */
    const draftForPreview = () => posters.web && ({
        id: 'draft',
        image: posters.web.previewUrl,
        mobileImage: posters.mobile && mobileEnabled ? posters.mobile.previewUrl : null,
        ratio: posters.web.width && posters.web.height ? posters.web.width / posters.web.height : null,
        mobileRatio: posters.mobile?.width ? posters.mobile.width / posters.mobile.height : null,
        exclusiveFor: tier === EVERYONE ? null : tier,
        title: title.trim() || null,
        note: note.trim() || null,
    });

    const openPreview = () => {
        if (!posters.web) { setErrors((p) => ({ ...p, image: 'Add the poster to preview it.' })); setPosterTab('web'); return; }
        const { startsAt } = whenToPayload(when);
        const at = startsAt ? new Date(startsAt) : new Date();
        const list = previewList(history, { at, draft: draftForPreview(), position });
        setPreview({
            list,
            caption: list.length > 1
                ? `Yours is ${ordinal(list.findIndex((x) => x.id === 'draft') + 1)} of ${list.length} — as visitors will see it ${startsAt ? `on ${formatIST(startsAt)}` : 'once you publish'}.`
                : `As visitors will see it ${startsAt ? `on ${formatIST(startsAt)}` : 'once you publish'}.`,
        });
    };

    const clearSlot = (slotKey) => {
        if (previewsRef.current[slotKey]) URL.revokeObjectURL(previewsRef.current[slotKey]);
        previewsRef.current[slotKey] = '';
        setPosters((p) => ({ ...p, [slotKey]: null }));
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleDrop = (e) => {
        e.preventDefault(); setDragOver(false);
        applyFile(posterTab, e.dataTransfer.files?.[0]);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (submitting) return;

        const nextErrors = { ...whenErrors(when) };
        if (!posters.web) nextErrors.image = 'Please upload the poster.';
        if (Object.keys(nextErrors).length) {
            setErrors(nextErrors);
            // Surface the offending slot — an error on a hidden tab is invisible.
            if (nextErrors.image) setPosterTab('web');
            return;
        }

        setSubmitting(true); setBanner(null);
        try {
            const fd = new FormData();
            fd.append('image', posters.web.file);
            if (posters.mobile) {
                fd.append('mobileImage', posters.mobile.file);
                fd.append('mobileEnabled', mobileEnabled ? 'true' : 'false');
            }
            fd.append('exclusiveFor', tier === EVERYONE ? '' : tier);
            const { startsAt, endsAt } = whenToPayload(when);
            if (startsAt) fd.append('startsAt', startsAt);
            if (endsAt) fd.append('endsAt', endsAt);
            fd.append('position', String(position));
            if (title.trim()) fd.append('title', title.trim());
            if (note.trim()) fd.append('note', note.trim());

            const res = await fetch('/api/admin/announcements', { method: 'POST', body: fd });
            const json = await res.json().catch(() => null);

            if (!res.ok || !json?.success) {
                if (json?.errors) {
                    setErrors(json.errors);
                    if (json.errors.image) setPosterTab('web');
                    else if (json.errors.mobileImage) setPosterTab('mobile');
                }
                setBanner({ type: 'error', text: json?.message || 'Could not publish the announcement.' });
                return;
            }

            setBanner({
                type: 'success',
                text: json.scheduled
                    ? `Scheduled — it goes live ${formatIST(startsAt)} IST, by itself. See it under All Announcements.`
                    : posters.mobile
                        ? 'Announcement is live — phones get the phone poster, everything else the main one.'
                        : 'Announcement is live for every visitor.'
            });
            resetPosters(); setTier(EVERYONE); setTitle(''); setNote(''); setWhen(EMPTY_WHEN); setPosition(0);
            setPosterTab('web'); setMobileEnabled(true);
            loadHistory();
        } catch {
            setBanner({ type: 'error', text: 'Network error — please check your connection and try again.' });
        } finally {
            setSubmitting(false);
        }
    };

    const runAction = async (id, action) => {
        if (action === 'delete' && !window.confirm('Permanently delete this announcement? This cannot be undone.')) return;
        if (action === 'remove-mobile' && !window.confirm('Remove the mobile poster? Phones will fall back to the web & tablet poster.')) return;

        setBusyId(id);
        try {
            if (action === 'delete') {
                await fetch(`/api/admin/announcements/${id}`, { method: 'DELETE' });
            } else {
                await fetch(`/api/admin/announcements/${id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action })
                });
            }
            await loadHistory();
        } finally {
            setBusyId(null);
        }
    };

    /** Reschedule one: { startsAt, endsAt } in IST. */
    const saveSchedule = async () => {
        if (!editWhen) return;
        const found = whenErrors(editWhen.value);
        if (Object.keys(found).length) { setEditWhen((e) => ({ ...e, errors: found })); return; }
        setBusyId(editWhen.id);
        try {
            const res = await fetch(`/api/admin/announcements/${editWhen.id}`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'schedule', ...whenToPayload(editWhen.value) }),
            });
            const json = await res.json().catch(() => null);
            if (!res.ok || !json?.success) { setEditWhen((e) => ({ ...e, errors: json?.errors || { startsAt: json?.message || 'Could not save.' } })); return; }
            setEditWhen(null);
            await loadHistory();
        } finally {
            setBusyId(null);
        }
    };

    const startReschedule = (a) => {
        const st = annStatus(a, new Date());
        const s0 = toISTInputs(a.startsAt);
        const e0 = toISTInputs(a.endsAt);
        setEditWhen({
            id: a._id,
            live: st === 'live',
            value: { mode: st === 'scheduled' ? 'schedule' : 'now', startDate: s0.date, startTime: s0.time, ending: Boolean(a.endsAt), endDate: e0.date, endTime: e0.time },
            errors: {},
        });
    };

    /** Move one up or down the carousel's queue. */
    const moveInQueue = async (i, d) => {
        const j = i + d;
        if (j < 0 || j >= queue.length) return;
        const ids = queue.map((a) => a._id);
        [ids[i], ids[j]] = [ids[j], ids[i]];
        setBusyId(queue[i]._id);
        try {
            const res = await fetch('/api/admin/announcements/order', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
            if (!res.ok) setBanner({ type: 'error', text: 'Could not save the new order — please reload and try again.' });
            await loadHistory();
        } finally {
            setBusyId(null);
        }
    };

    /** Attach or replace the phone poster on an existing announcement (any size). */
    const uploadMobileFor = async (id, picked) => {
        if (!picked) return;
        if (!/^image\//.test(picked.type) || picked.size > MAX_PICK_BYTES) {
            setBanner({ type: 'error', text: 'Please choose an image file (JPG, PNG or WEBP).' });
            return;
        }
        setBusyId(id);
        try {
            const { file: f } = await prepareImage(picked);
            const fd = new FormData();
            fd.append('mobileImage', f);
            const res = await fetch(`/api/admin/announcements/${id}`, { method: 'PATCH', body: fd });
            const json = await res.json().catch(() => null);
            if (!res.ok || !json?.success) {
                setBanner({ type: 'error', text: json?.message || 'Could not save the mobile poster.' });
            }
            await loadHistory();
        } catch {
            setBanner({ type: 'error', text: 'Network error — please try again.' });
        } finally {
            setBusyId(null);
        }
    };

    const pickMobileFor = (id) => {
        setPendingMobileId(id);
        if (historyFileRef.current) {
            historyFileRef.current.value = '';
            historyFileRef.current.click();
        }
    };

    const current = posters[posterTab];
    const slotError = errors[activeSlot.field];

    const panel = (
            <div
                className={`ann-mgr-panel${embedded ? ' is-page' : ''}`}
                role={embedded ? 'region' : 'dialog'}
                aria-modal={embedded ? undefined : 'true'}
                aria-label="Manage announcements"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="ann-mgr-head">
                    <div className="ann-mgr-head-title">
                        <span className="ann-mgr-head-icon"><IconMegaphone /></span>
                        <div>
                            <h3>Announcements</h3>
                            <p>Create what students see the moment they visit — no code push needed.</p>
                        </div>
                    </div>
                    {!embedded && (
                        <button type="button" className="ann-mgr-close" onClick={onClose} aria-label="Close"><IconClose /></button>
                    )}
                </div>

                <div className="ann-mgr-tabs" role="tablist">
                    <button type="button" role="tab" aria-selected={tab === 'create'} className={tab === 'create' ? 'is-active' : ''} onClick={() => setTab('create')}>New Announcement</button>
                    <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'is-active' : ''} onClick={() => setTab('history')}>
                        All Announcements{history.length > 0 ? ` (${history.length})` : ''}
                    </button>
                </div>

                <div className="ann-mgr-body">
                    {tab === 'create' ? (
                        <form className="ann-form" onSubmit={handleSubmit} noValidate>
                            {banner && (
                                <div className={`ann-form-banner ${banner.type}`} role="status">
                                    {banner.type === 'success' ? <IconCheckCircle /> : <IconAlert />}
                                    <span>{banner.text}</span>
                                </div>
                            )}

                            <div className="ann-form-grid">
                                {/* Poster uploads — one tab per screen size, each with its
                                    own correctly-proportioned download template. */}
                                <div className="ann-field ann-poster-field">
                                    <label className="ann-poster-heading">Announcement Posters <span className="req">*</span></label>

                                    <div className="ann-poster-tabs" role="tablist" aria-label="Poster size">
                                        {POSTER_SLOTS.map((slot) => {
                                            const Ic = SLOT_ICONS[slot.key];
                                            const filled = Boolean(posters[slot.key]);
                                            const hasError = Boolean(errors[slot.field]);
                                            return (
                                                <button
                                                    key={slot.key}
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={posterTab === slot.key}
                                                    className={`ann-poster-tab ${posterTab === slot.key ? 'is-active' : ''} ${hasError ? 'has-error' : ''}`}
                                                    onClick={() => setPosterTab(slot.key)}
                                                >
                                                    <span className="ann-poster-tab-ic"><Ic /></span>
                                                    <span className="ann-poster-tab-txt">
                                                        <strong>{slot.tab}</strong>
                                                        <small>Any size · {slot.required ? 'Required' : 'Optional'}</small>
                                                    </span>
                                                    {/* The ✓ is the only thing in the third column, and only
                                                        once a file is staged — otherwise the label has the
                                                        whole tab to itself and never wraps. */}
                                                    {filled && <span className="ann-poster-tab-state"><IconCheckCircle /></span>}
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <div className="ann-field-label-row">
                                        <label htmlFor="ann-poster-input">
                                            {activeSlot.label} {activeSlot.required ? <span className="req">*</span> : <span className="ann-optional">(optional)</span>}
                                        </label>
                                        <a href={activeSlot.template} download={activeSlot.downloadAs} className="ann-template-link">
                                            <IconDownloadTemplate /> Template (optional)
                                        </a>
                                    </div>

                                    <div
                                        className={`ann-dropzone is-${activeSlot.key} ${dragOver ? 'is-drag' : ''} ${slotError ? 'has-error' : ''} ${current ? 'has-image' : ''}`}
                                        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                                        onDragLeave={() => setDragOver(false)}
                                        onDrop={handleDrop}
                                        onClick={() => !current && fileInputRef.current?.click()}
                                    >
                                        {/* One input, reused by whichever tab is open — its value is
                                            cleared on every open so re-picking the same file still fires. */}
                                        <input
                                            id="ann-poster-input"
                                            ref={fileInputRef} type="file" accept="image/*" hidden
                                            onChange={(e) => applyFile(posterTab, e.target.files?.[0])}
                                        />
                                        {current ? (
                                            <>
                                                <img src={current.previewUrl} alt={`${activeSlot.label} preview`} className="ann-dropzone-preview" />
                                                <button type="button" className="ann-dropzone-remove" onClick={(e) => { e.stopPropagation(); clearSlot(posterTab); }} aria-label={`Remove ${activeSlot.label}`}>
                                                    <IconTrash />
                                                </button>
                                            </>
                                        ) : (
                                            <div className="ann-dropzone-empty">
                                                <span className="ann-dropzone-ic"><IconUpload /></span>
                                                <strong>Drop an image, or click to browse</strong>
                                                <span>Any size or shape · JPG, PNG or WEBP — big photos are shrunk for you</span>
                                            </div>
                                        )}
                                    </div>

                                    <span className="ann-poster-blurb">{activeSlot.blurb}</span>
                                    {slotError && <span className="ann-error">{slotError}</span>}

                                    {activeSlot.key === 'mobile' && posters.mobile && (
                                        <label className="ann-switch-row">
                                            <button
                                                type="button" role="switch" aria-checked={mobileEnabled}
                                                className={`ann-switch ${mobileEnabled ? 'is-on' : ''}`}
                                                onClick={() => setMobileEnabled((v) => !v)}
                                            >
                                                <span />
                                            </button>
                                            <span>{mobileEnabled ? 'Phones will see this mobile poster' : 'Saved but off — phones will see the web poster'}</span>
                                        </label>
                                    )}
                                </div>

                                {/* Right column — tier + optional text */}
                                <div className="ann-field-stack">
                                    <div className="ann-field">
                                        <label>Who is it for?</label>
                                        <div className="ann-tier-grid">
                                            <button
                                                type="button"
                                                className={`ann-tier-chip ann-tier-everyone ${tier === EVERYONE ? 'is-active' : ''}`}
                                                onClick={() => { setTier(EVERYONE); setErrors((p) => ({ ...p, exclusiveFor: undefined })); }}
                                            >
                                                <strong>Everyone</strong>
                                                <span>No ribbon on the poster</span>
                                            </button>
                                            {TIER_OPTIONS.map((t) => (
                                                <button
                                                    key={t.value}
                                                    type="button"
                                                    className={`ann-tier-chip ${tier === t.value ? 'is-active' : ''}`}
                                                    onClick={() => { setTier(t.value); setErrors((p) => ({ ...p, exclusiveFor: undefined })); }}
                                                >
                                                    <strong>{t.year} Passouts</strong>
                                                    {t.program && <span>{t.program}</span>}
                                                </button>
                                            ))}
                                        </div>
                                        <span className="cat-help">A batch only adds an “Exclusive for …” ribbon on the poster — every visitor still sees it.</span>
                                        {errors.exclusiveFor && <span className="ann-error">{errors.exclusiveFor}</span>}
                                    </div>

                                    <div className="ann-field">
                                        <label>When</label>
                                        <ScheduleFields value={when} onChange={(v) => { setWhen(v); setErrors((p) => ({ ...p, startsAt: undefined, endsAt: undefined })); }} errors={errors} />
                                    </div>

                                    {queue.length > 0 && (
                                        <div className="ann-field">
                                            <label htmlFor="ann-position">Place in the carousel</label>
                                            <select id="ann-position" className="cat-select" value={position} onChange={(e) => setPosition(Number(e.target.value))}>
                                                {Array.from({ length: queue.length + 1 }, (_, i) => (
                                                    <option key={i} value={i}>
                                                        {i === 0 ? `1st — shown first${queue[0] ? ` (before “${labelOf(queue[0])}”)` : ''}` : `${ordinal(i + 1)} — after “${labelOf(queue[i - 1])}”`}
                                                    </option>
                                                ))}
                                            </select>
                                            <span className="cat-help">Order among the {queue.length} live &amp; scheduled announcement{queue.length === 1 ? '' : 's'}. Reorder any time under All Announcements.</span>
                                        </div>
                                    )}

                                    <div className="ann-field">
                                        <label htmlFor="ann-title">Title <span className="ann-optional">(optional)</span></label>
                                        <input id="ann-title" type="text" maxLength={80} placeholder="e.g. Round 2 Offline Assessment"
                                            value={title} onChange={(e) => setTitle(e.target.value)} />
                                    </div>

                                    <div className="ann-field">
                                        <label htmlFor="ann-note">Note <span className="ann-optional">(optional)</span></label>
                                        <textarea id="ann-note" rows={3} maxLength={220} placeholder="A short line shown alongside the image on mobile…"
                                            value={note} onChange={(e) => setNote(e.target.value)} />
                                    </div>
                                </div>
                            </div>

                            <div className="ann-form-footer">
                                <span className="ann-form-hint">{when.mode === 'schedule' ? 'It goes live by itself at the time you picked — nothing else to do.' : 'It joins the live announcements straight away; several turn in a carousel.'}</span>
                                <button type="button" className="dash-btn ann-preview-btn" onClick={openPreview} disabled={submitting}>
                                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
                                    Preview
                                </button>
                                <button type="submit" className="dash-btn dash-btn--primary" disabled={submitting}>
                                    {submitting ? (when.mode === 'schedule' ? 'Scheduling…' : 'Publishing…') : when.mode === 'schedule' ? 'Schedule Announcement' : 'Publish Now'}
                                </button>
                            </div>
                        </form>
                    ) : (
                        <div className="ann-history">
                            {banner && tab === 'history' && (
                                <div className={`ann-form-banner ${banner.type}`} role="status">
                                    {banner.type === 'success' ? <IconCheckCircle /> : <IconAlert />}
                                    <span>{banner.text}</span>
                                </div>
                            )}

                            {loadingHistory ? (
                                <div className="ann-history-empty">Loading…</div>
                            ) : history.length === 0 ? (
                                <div className="ann-history-empty">No announcements yet — create your first one.</div>
                            ) : (
                                <>
                                    {/* The preview of what every visitor sees right now. */}
                                    <div className="ann-history-tools">
                                        <span>{queue.filter((a) => annStatus(a, now) === 'live').length} live · {queue.filter((a) => annStatus(a, now) === 'scheduled').length} scheduled</span>
                                        <button
                                            type="button"
                                            className="dash-btn ann-preview-btn"
                                            disabled={!history.some((a) => annStatus(a, now) === 'live')}
                                            onClick={() => setPreview({ list: previewList(history), caption: 'What every visitor sees right now.' })}
                                        >
                                            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
                                            Preview the website now
                                        </button>
                                    </div>
                                    {[
                                        ['Live & Scheduled', queue, 'In the order the carousel shows them — use the arrows to reorder.'],
                                        ['Ended & taken down', history.filter((a) => ['off', 'ended'].includes(annStatus(a, now))), 'Reactivate one to put it back.'],
                                    ].filter(([, items]) => items.length).map(([heading, items, hint]) => (
                                        <section key={heading} className="ann-history-group">
                                            <h4>{heading} <small>{items.length}</small></h4>
                                            <p className="ann-history-hint">{hint}</p>
                                            {items.map((a) => {
                                    const hasMobile = Boolean(a.hasMobile);
                                    const mobileOn = hasMobile && a.mobileEnabled !== false;
                                    const busy = busyId === a._id;
                                    const st = annStatus(a, now);
                                    const qi = queue.findIndex((x) => x._id === a._id);
                                    return (
                                        <div key={a._id} className={`ann-history-card is-${st}`}>
                                            <div className="ann-history-main">
                                                {qi >= 0 && (
                                                    <div className="ann-history-order" aria-label="Order in the carousel">
                                                        <button type="button" className="evm-icon-btn" disabled={busy || qi === 0} onClick={() => moveInQueue(qi, -1)} aria-label="Move earlier in the carousel" title="Earlier"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6" /></svg></button>
                                                        <span>{qi + 1}</span>
                                                        <button type="button" className="evm-icon-btn" disabled={busy || qi === queue.length - 1} onClick={() => moveInQueue(qi, 1)} aria-label="Move later in the carousel" title="Later"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></button>
                                                    </div>
                                                )}
                                                <div className="ann-history-thumbs">
                                                    <span className="ann-history-thumb-wrap" title="Web & tablet poster">
                                                        <img src={posterUrl(a, 'web')} alt="" className="ann-history-thumb" />
                                                        <em className="ann-history-thumb-tag"><IconMonitor /></em>
                                                    </span>
                                                    {hasMobile && (
                                                        <span className={`ann-history-thumb-wrap ${mobileOn ? '' : 'is-off'}`} title={mobileOn ? 'Mobile poster — live on phones' : 'Mobile poster — currently off'}>
                                                            <img src={posterUrl(a, 'mobile')} alt="" className="ann-history-thumb" />
                                                            <em className="ann-history-thumb-tag"><IconPhone /></em>
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="ann-history-info">
                                                    <div className="ann-history-top">
                                                        <StatusPill a={a} now={now} />
                                                        <span className="ann-history-tier">{a.exclusiveFor || 'Everyone'}</span>
                                                    </div>
                                                    {a.title && <strong className="ann-history-title">{a.title}</strong>}
                                                    <span className={`ann-history-date is-${st}`}>{whenLine(a, now)}</span>
                                                </div>

                                                <div className="ann-history-actions">
                                                    {st === 'scheduled' && (
                                                        <button type="button" className="dash-btn dash-btn--primary" disabled={busy} onClick={() => runAction(a._id, 'publish-now')}>Publish now</button>
                                                    )}
                                                    {(st === 'scheduled' || st === 'live') && (
                                                        <button type="button" className="dash-btn" disabled={busy} onClick={() => startReschedule(a)}>{st === 'scheduled' ? 'Reschedule' : 'Set end time'}</button>
                                                    )}
                                                    {st === 'scheduled' && (
                                                        <button type="button" className="dash-btn" disabled={busy} onClick={() => runAction(a._id, 'deactivate')}>Cancel</button>
                                                    )}
                                                    {st === 'live' && (
                                                        <button type="button" className="dash-btn" disabled={busy} onClick={() => runAction(a._id, 'deactivate')}>Take Down</button>
                                                    )}
                                                    {(st === 'off' || st === 'ended') && (
                                                        <button type="button" className="dash-btn" disabled={busy} onClick={() => runAction(a._id, 'activate')}>Reactivate</button>
                                                    )}
                                                    <button type="button" className="dash-btn dash-btn--ghost ann-history-delete" disabled={busy} onClick={() => runAction(a._id, 'delete')} aria-label="Delete">
                                                        <IconTrash />
                                                    </button>
                                                </div>
                                            </div>

                                            {editWhen?.id === a._id && (
                                                <div className="ann-history-when">
                                                    <ScheduleFields
                                                        idPrefix={`ann-when-${a._id}`}
                                                        value={editWhen.value}
                                                        onChange={(v) => setEditWhen((e) => ({ ...e, value: v, errors: {} }))}
                                                        errors={editWhen.errors}
                                                        allowNow={!editWhen.live}
                                                    />
                                                    <div className="ann-history-when-foot">
                                                        <button type="button" className="dash-btn" disabled={busy} onClick={() => setEditWhen(null)}>Cancel</button>
                                                        <button type="button" className="dash-btn dash-btn--primary" disabled={busy} onClick={saveSchedule}>Save schedule</button>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Mobile-poster strip — upload, swap on/off, replace or remove,
                                                independently of whether the announcement itself is live. */}
                                            <div className="ann-history-mobile">
                                                <span className="ann-history-mobile-label"><IconPhone /> Phone poster</span>
                                                {hasMobile ? (
                                                    <>
                                                        <button
                                                            type="button" role="switch" aria-checked={mobileOn} disabled={busy}
                                                            className={`ann-switch ${mobileOn ? 'is-on' : ''}`}
                                                            onClick={() => runAction(a._id, mobileOn ? 'disable-mobile' : 'enable-mobile')}
                                                            aria-label={mobileOn ? 'Turn the mobile poster off' : 'Turn the mobile poster on'}
                                                        >
                                                            <span />
                                                        </button>
                                                        <span className="ann-history-mobile-state">
                                                            {mobileOn ? 'On — phones see this poster' : 'Off — phones see the web poster'}
                                                        </span>
                                                        <span className="ann-history-mobile-links">
                                                            <button type="button" className="ann-link-btn" disabled={busy} onClick={() => pickMobileFor(a._id)}>Replace</button>
                                                            <button type="button" className="ann-link-btn is-danger" disabled={busy} onClick={() => runAction(a._id, 'remove-mobile')}>Remove</button>
                                                        </span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <span className="ann-history-mobile-state">Not uploaded — phones see the web poster</span>
                                                        <span className="ann-history-mobile-links">
                                                            <button type="button" className="ann-link-btn" disabled={busy} onClick={() => pickMobileFor(a._id)}>Upload phone poster</button>
                                                        </span>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    );
                                            })}
                                        </section>
                                    ))}
                                </>
                            )}

                            {/* Shared picker for the per-card mobile poster uploads. */}
                            <input
                                ref={historyFileRef} type="file" accept="image/*" hidden
                                onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (pendingMobileId) uploadMobileFor(pendingMobileId, f);
                                    setPendingMobileId(null);
                                }}
                            />
                        </div>
                    )}
                </div>
            </div>
    );

    const withPreview = (
        <>
            {panel}
            {preview && <AnnouncementPreview list={preview.list} caption={preview.caption} onClose={() => setPreview(null)} />}
        </>
    );

    if (embedded) return withPreview;
    return (
        <div className="ann-mgr-overlay" onClick={onClose}>
            {withPreview}
        </div>
    );
}
