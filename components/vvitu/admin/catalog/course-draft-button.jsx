'use client';

import { useState } from 'react';
import { useAdmin } from '../admin-context';

// "Save as Draft" on the course form (Admin → Website → Courses We Offer).
//
// Saves the form exactly as it stands — half-finished is fine, nothing is
// validated — and stays on the form: no page reload, no jump back to the list.
// The website never sees a draft; the course goes live only with "Add Course"
// / "Save Changes", which also clears the draft.
//
// Kept in its own component on purpose: it holds its own state, so the course
// form itself was not touched beyond placing this button in its footer.
//
// `form.__draftId` remembers which draft a NEW course is writing to, so saving
// again updates the same draft (and "Add Course" can clear it). An existing
// course has one draft, keyed by the course.

const time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

export default function CourseDraftButton({ form, setForm, editing, toPayload, onSaved, savedAt = null, disabled = false }) {
    const { unauthorized } = useAdmin();
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState(null); // { ok, text }

    const save = async () => {
        if (saving) return;
        setSaving(true);
        setStatus(null);
        try {
            const res = await fetch('/api/admin/catalog/courses/drafts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ form: toPayload(form), courseId: editing?.id || null, draftId: form.__draftId || null }),
            });
            if (res.status === 401) { unauthorized(); return; }
            const json = await res.json().catch(() => null);
            if (!res.ok || !json?.success) throw new Error(json?.message || 'Could not save the draft.');
            if (!editing) setForm((f) => ({ ...f, __draftId: json.id }));
            setStatus({ ok: true, text: `Draft saved at ${time(json.savedAt)} — not on the website yet.` });
            // Refresh the list behind the form quietly; the form keeps what is typed.
            onSaved?.();
        } catch (e) {
            setStatus({ ok: false, text: e.message || 'Network error. Please try again.' });
        } finally {
            setSaving(false);
        }
    };

    const note = status?.text || (savedAt ? `Last draft saved ${new Date(savedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.` : '');

    return (
        <>
            {note && <span className={`cat-draft-status${status && !status.ok ? ' is-error' : ''}`} role="status">{note}</span>}
            <button type="button" className="dash-btn cat-draft-btn" onClick={save} disabled={saving || disabled}>
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14h6M9 17.5h4" />
                </svg>
                {saving ? 'Saving draft…' : 'Save as Draft'}
            </button>
        </>
    );
}
