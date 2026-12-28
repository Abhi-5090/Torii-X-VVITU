'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { answerText } from '../../../../lib/process-form-schema';
import { useAdmin } from '../admin-context';
import { IconAlert } from '../../dashboard/dashboard-icons';

// Admin → Website → Selection Process → Registrations → ✎ on a row: correct a
// student's answers (a misspelt name, a wrong mobile number…).
//
// Every question on the form as it stands can be changed, with the same input
// the student had and the same rules (the server re-checks with
// validateAnswers). Only the answers that actually changed are sent, so a
// question whose options were edited since is left alone unless touched.
// Read-only, with the reason shown:
//   - file answers (resume…) — open or download them, not replaced here
//   - an eligibility drive's roll number and list details — they are the
//     college's list; correct the list instead
//   - answers to questions since removed from the form
// "One registration per value" still applies: a roll number or email another
// registration already uses is refused, and the field says so.

const toInput = (f, v) => {
    if (f.type === 'checkboxes') return Array.isArray(v) ? v : [];
    if (v === undefined || v === null) return '';
    return typeof v === 'object' ? '' : String(v);
};
const same = (a, b) => (Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a || []) === JSON.stringify(b || []) : String(a ?? '') === String(b ?? ''));

const INPUT_TYPE = { email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url', text: 'text' };

export default function RegistrationEditDialog({ processId, fields, record, eligibility, removedQuestions = [], onClose, onSaved }) {
    const { unauthorized } = useAdmin();
    const reg = record.reg;
    const editable = useMemo(() => fields.filter((f) => f.type !== 'file'), [fields]);
    const files = useMemo(() => fields.filter((f) => f.type === 'file'), [fields]);
    const initial = useMemo(() => Object.fromEntries(editable.map((f) => [f.id, toInput(f, reg.answers?.[f.id])])), [editable, reg]);
    const [values, setValues] = useState(initial);
    const [errors, setErrors] = useState({});
    const [problem, setProblem] = useState('');
    const [saving, setSaving] = useState(false);
    const [mounted, setMounted] = useState(false);
    const firstRef = useRef(null);
    const closeRef = useRef(onClose);
    closeRef.current = onClose;

    const changed = editable.filter((f) => !same(values[f.id], initial[f.id]));
    const dirty = changed.length > 0;
    const dirtyRef = useRef(dirty);
    dirtyRef.current = dirty;

    useEffect(() => {
        setMounted(true);
        const { overflow } = document.body.style;
        document.body.style.overflow = 'hidden';
        const back = document.activeElement;
        const onKey = (e) => { if (e.key === 'Escape') tryClose(); };
        window.addEventListener('keydown', onKey);
        requestAnimationFrame(() => firstRef.current?.focus({ preventScroll: true }));
        return () => {
            document.body.style.overflow = overflow;
            window.removeEventListener('keydown', onKey);
            if (back && typeof back.focus === 'function') back.focus({ preventScroll: true });
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    function tryClose() {
        if (dirtyRef.current && !window.confirm('Discard your changes to this registration?')) return;
        closeRef.current();
    }

    const setValue = (id, v) => {
        setValues((x) => ({ ...x, [id]: v }));
        setErrors((e) => { if (!e[id]) return e; const n = { ...e }; delete n[id]; return n; });
    };

    const save = async (e) => {
        e.preventDefault();
        if (saving || !dirty) return;
        setSaving(true); setProblem('');
        try {
            const answers = Object.fromEntries(changed.map((f) => [f.id, values[f.id]]));
            const res = await fetch(`/api/admin/site/processes/${processId}/registrations/${reg.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ answers }),
            });
            if (res.status === 401) { unauthorized(); return; }
            const json = await res.json().catch(() => null);
            if (!res.ok || !json?.success) {
                if (json?.errors) setErrors(json.errors);
                throw new Error(json?.message || 'Could not save the changes.');
            }
            onSaved(json.row, changed.map((f) => f.label));
        } catch (err) {
            setProblem(err.message || 'Network error. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    if (!mounted) return null;
    const who = record.name || reg.answers?.['full-name'] || record.usn || reg.registrationId;

    const fieldInput = (f, i) => {
        const id = `re-${f.id}`;
        const v = values[f.id];
        const common = { id, ref: i === 0 ? firstRef : undefined, 'aria-invalid': Boolean(errors[f.id]) || undefined };
        if (f.type === 'textarea') return <textarea {...common} rows={3} value={v} onChange={(e) => setValue(f.id, e.target.value)} />;
        if (f.type === 'select' || f.type === 'radio') {
            return (
                <select {...common} className="cat-select" value={v} onChange={(e) => setValue(f.id, e.target.value)}>
                    <option value="">{f.required ? 'Choose…' : '— No answer —'}</option>
                    {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    {v && !f.options.includes(v) && <option value={v}>{v} (no longer an option)</option>}
                </select>
            );
        }
        if (f.type === 'checkboxes') {
            return (
                <div className="web-re-checks" role="group" aria-labelledby={`${id}-label`}>
                    {f.options.map((o, j) => (
                        <label key={o} className={`web-re-check${v.includes(o) ? ' is-on' : ''}`}>
                            <input type="checkbox" ref={i === 0 && j === 0 ? firstRef : undefined} checked={v.includes(o)} onChange={(e) => setValue(f.id, e.target.checked ? [...v, o] : v.filter((x) => x !== o))} />
                            <span>{o}</span>
                        </label>
                    ))}
                </div>
            );
        }
        return (
            <input
                {...common}
                type={INPUT_TYPE[f.type] || 'text'}
                inputMode={f.type === 'phone' ? 'numeric' : undefined}
                min={f.type === 'number' && f.min !== null ? f.min : undefined}
                max={f.type === 'number' && f.max !== null ? f.max : undefined}
                step={f.type === 'number' ? 'any' : undefined}
                value={v}
                onChange={(e) => setValue(f.id, e.target.value)}
            />
        );
    };

    return createPortal(
        <div className="web-re-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) tryClose(); }}>
            <form className="web-re-dialog" role="dialog" aria-modal="true" aria-labelledby="web-re-title" onSubmit={save} noValidate>
                <header className="web-re-head">
                    <div>
                        <span className="web-re-kicker">Edit registration · <code>{reg.registrationId}</code></span>
                        <h3 id="web-re-title">{who}</h3>
                    </div>
                    <button type="button" className="evm-icon-btn" onClick={tryClose} aria-label="Close" title="Close">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                    </button>
                </header>

                <div className="web-re-body">
                    {problem && <div className="ann-form-banner error" role="alert"><IconAlert /><span>{problem}</span></div>}

                    {eligibility && (
                        <div className="web-re-readonly">
                            <p className="web-re-note">From the eligibility list — correct the list to change these.</p>
                            <dl>
                                <div><dt>{eligibility.usnColumn || 'Roll Number'}</dt><dd>{record.usn || '—'}</dd></div>
                                {(eligibility.columns || []).filter((c) => c !== eligibility.usnColumn).slice(0, 6).map((c) => (
                                    <div key={c}><dt>{c}</dt><dd>{String(record.data?.[c] ?? '') || '—'}</dd></div>
                                ))}
                            </dl>
                        </div>
                    )}

                    {editable.length === 0 && <p className="web-re-note">This form has no answers that can be edited here.</p>}

                    {editable.map((f, i) => (
                        <div key={f.id} className={`ann-field${changed.includes(f) ? ' is-changed' : ''}`}>
                            <label htmlFor={`re-${f.id}`} id={`re-${f.id}-label`}>
                                {f.label} {f.required ? <span className="req">*</span> : <span className="ann-optional">(optional)</span>}
                                {changed.includes(f) && <span className="web-re-changed">changed</span>}
                            </label>
                            {fieldInput(f, i)}
                            {changed.includes(f) && <span className="web-re-was">Was: {answerText(f, reg.answers?.[f.id]) || '— no answer —'}</span>}
                            {errors[f.id] && <span className="ann-error">{errors[f.id]}</span>}
                        </div>
                    ))}

                    {(files.length > 0 || removedQuestions.length > 0) && (
                        <div className="web-re-readonly">
                            <p className="web-re-note">Not editable here.</p>
                            <dl>
                                {files.map((f) => {
                                    const a = reg.answers?.[f.id];
                                    return (
                                        <div key={f.id}>
                                            <dt>{f.label}</dt>
                                            <dd>{a?.fileId ? <a href={`/api/admin/site/processes/${processId}/files/${a.fileId}`} target="_blank" rel="noopener noreferrer">{a.name}</a> : '—'}</dd>
                                        </div>
                                    );
                                })}
                                {removedQuestions.map((q) => (
                                    <div key={q.id}><dt>{q.label}</dt><dd>{answerText(q, reg.answers?.[q.id]) || '—'}</dd></div>
                                ))}
                            </dl>
                        </div>
                    )}
                </div>

                <footer className="web-re-foot">
                    <span className="web-re-hint">{dirty ? `${changed.length} change${changed.length === 1 ? '' : 's'} · the Excel and analytics follow on save` : 'Change any answer, then save.'}</span>
                    <button type="button" className="dash-btn" onClick={tryClose} disabled={saving}>Cancel</button>
                    <button type="submit" className="dash-btn dash-btn--primary" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save changes'}</button>
                </footer>
            </form>
        </div>,
        document.body
    );
}
