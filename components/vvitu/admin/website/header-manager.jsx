'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { HEADER_LIMITS, OPTION_KINDS, STATE_LABELS, validateHeader, resolveRegisterOptions } from '../../../../lib/header-schema';
import { intakeStatusFrom } from '../../../../lib/catalog-view';
import { registrationState } from '../../../../lib/process-form-schema';
import { useAdmin } from '../admin-context';
import { IconCheckCircle, IconAlert, IconPanelTop } from '../../dashboard/dashboard-icons';
import { IconPlus, IconX, OrderArrows, Toggle, moveItem, fieldError } from '../catalog/catalog-fields';
import WhatsAppGlyph from '../../whatsapp-glyph';

// Admin → Website → Header: the two buttons at the top right of every page.
//
//   Register        what it offers, in order — programmes (from Programs We
//                   Offer), selection processes with a registration form, or
//                   any link. None → it opens the programme form as before;
//                   one → straight there; two or more → a menu.
//   Join Community  the pop-up's wording, the community invite and the groups.
//
// The preview at the top is built with the same function the website uses
// (resolveRegisterOptions), so what it shows — including which options are
// left out and why — is exactly what visitors get. Nothing is saved until
// "Save Header".

const L = HEADER_LIMITS;
let uid = 0;
const k = () => `hd${++uid}`;

const toForm = (h) => ({
    register: {
        visible: h.register.visible !== false,
        label: h.register.label || 'Register',
        options: (h.register.options || []).map((o) => ({ k: k(), id: o.id || '', kind: o.kind || 'program', ref: o.ref || '', url: o.url || '', label: o.label || '', note: o.note || '', visible: o.visible !== false })),
    },
    whatsapp: {
        ...h.whatsapp,
        visible: h.whatsapp.visible !== false,
        groups: (h.whatsapp.groups || []).map((g) => ({ k: k(), id: g.id || '', label: g.label || '', sub: g.sub || '', url: g.url || '' })),
    },
});

const toPayload = (f) => ({
    register: {
        visible: f.register.visible,
        label: f.register.label,
        options: f.register.options.map(({ id, kind, ref, url, label, note, visible }) => ({ id, kind, ...(kind === 'link' ? { url } : { ref }), label, note, visible })),
    },
    whatsapp: {
        visible: f.whatsapp.visible,
        label: f.whatsapp.label,
        title: f.whatsapp.title,
        subtitle: f.whatsapp.subtitle,
        communityTab: f.whatsapp.communityTab,
        communityText: f.whatsapp.communityText,
        communityUrl: f.whatsapp.communityUrl,
        groupsTab: f.whatsapp.groupsTab,
        groupsText: f.whatsapp.groupsText,
        groups: f.whatsapp.groups.map(({ id, label, sub, url }) => ({ id, label, sub, url })),
    },
});

/** Admin catalogue programmes → the site's programme shape (what resolveRegisterOptions reads). */
const siteProgramsOf = (programs) => programs.map((p) => ({
    id: p.key, name: p.name, year: p.year || '', visible: p.visible !== false,
    registrationKey: p.registrationKey || '', comingSoon: p.status === 'coming-soon',
}));

/** Admin processes → the site shape: only what the website would list. */
const siteProcessesOf = (processes) => processes
    .filter((p) => p.id && p.visible !== false && !p.unpublished)
    .map((p) => ({ id: p.id, name: p.name, subtitle: p.subtitle || '', registration: { state: registrationState(p.registration) } }));

const PROGRAM_STATUS = { open: 'Registrations open', closed: 'Registrations closed', 'coming-soon': 'Coming soon' };
const PROCESS_STATE = { open: 'Registration open', hold: 'Registration on hold', closed: 'Registration closed', off: 'No registration form' };

/** Why an option the admin added is not on the site (or '' when it is). */
function whyHidden(o, programs, processes) {
    if (!o.visible) return 'Switched off — kept here, not shown.';
    if (o.kind === 'program') {
        const p = programs.find((x) => x.key === o.ref);
        if (!o.ref) return '';
        if (!p) return 'That programme no longer exists.';
        if (!p.registrationKey) return 'That programme has no registration intake.';
        if (p.visible === false) return 'That programme is hidden in Programs We Offer, so it is not shown.';
    }
    if (o.kind === 'process') {
        if (!o.ref) return '';
        const p = processes.find((x) => x.id === o.ref);
        if (!p) return 'That process no longer exists.';
        if (p.visible === false || p.unpublished) return 'That process is not on the website, so it is not shown.';
        if (registrationState(p.registration) === 'off') return 'That process has no registration form switched on, so it is not shown.';
    }
    return '';
}

export default function HeaderManager({ header, processes, onChanged }) {
    const { unauthorized } = useAdmin();
    const [form, setForm] = useState(() => toForm(header));
    const [errors, setErrors] = useState({});
    const [banner, setBanner] = useState(null);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [catalog, setCatalog] = useState(null); // admin programmes (for the picker)
    const [catalogError, setCatalogError] = useState('');

    const loadCatalog = useCallback(async () => {
        try {
            const res = await fetch('/api/admin/catalog', { cache: 'no-store' });
            if (res.status === 401) { unauthorized(); return; }
            const json = await res.json();
            if (!json.success) throw new Error(json.message);
            setCatalog(json.programs || []);
            setCatalogError('');
        } catch {
            setCatalogError('Could not load the programmes. The programme options can still be saved; reload to see their names.');
        }
    }, [unauthorized]);
    useEffect(() => { loadCatalog(); }, [loadCatalog]);

    const programs = catalog || [];
    const registerable = programs.filter((p) => p.registrationKey);

    const setReg = (patch) => { setForm((f) => ({ ...f, register: { ...f.register, ...patch } })); setDirty(true); };
    const setWa = (patch) => { setForm((f) => ({ ...f, whatsapp: { ...f.whatsapp, ...patch } })); setDirty(true); };
    const setOption = (i, patch) => setReg({ options: form.register.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
    const setGroup = (i, patch) => setWa({ groups: form.whatsapp.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });

    // What the website will show, worked out the website's way.
    const preview = useMemo(() => {
        const sitePrograms = siteProgramsOf(programs);
        return resolveRegisterOptions(toPayload(form).register, {
            programs: sitePrograms,
            intakes: intakeStatusFrom(programs.map((p) => ({ ...p }))),
            processes: siteProcessesOf(processes),
        });
    }, [form, programs, processes]);

    const save = async () => {
        if (saving) return;
        setBanner(null);
        const payload = toPayload(form);
        const { ok, errors: found } = validateHeader(payload);
        if (!ok) {
            setErrors(found);
            setBanner({ type: 'error', text: 'Please fix the highlighted fields.' });
            return;
        }
        setSaving(true);
        try {
            const res = await fetch('/api/admin/site/header', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            if (res.status === 401) { unauthorized(); return; }
            const json = await res.json().catch(() => null);
            if (!res.ok || !json?.success) {
                if (json?.errors) setErrors(json.errors);
                throw new Error(json?.message || 'Could not save the header.');
            }
            setErrors({}); setDirty(false);
            setBanner({ type: 'success', text: 'Saved. The website’s header shows the change straight away.' });
            await onChanged();
        } catch (e) {
            setBanner({ type: 'error', text: e.message || 'Network error. Please try again.' });
        } finally {
            setSaving(false);
        }
    };

    const err = (name) => fieldError(errors, name);
    const reg = form.register;
    const wa = form.whatsapp;
    const behaviour = !preview.length
        ? 'With no option shown, the button opens the programme registration form, as it always has.'
        : preview.length === 1
            ? `With one option shown, the button goes straight to “${preview[0].label}”.`
            : `With ${preview.length} options shown, the button opens a menu of them (a sheet from the bottom on phones).`;

    return (
        <div className="ann-mgr-panel is-page evm cat">
            <div className="ann-mgr-head">
                <div className="ann-mgr-head-title">
                    <span className="ann-mgr-head-icon"><IconPanelTop /></span>
                    <div>
                        <h3>Header</h3>
                        <p>The two buttons at the top of every page: Register — what students can register for — and Join Community — the WhatsApp links.</p>
                    </div>
                </div>
            </div>

            <div className="ann-mgr-body">
                {banner && (
                    <div className={`ann-form-banner ${banner.type}`} role="status">
                        {banner.type === 'success' ? <IconCheckCircle /> : <IconAlert />}
                        <span>{banner.text}</span>
                    </div>
                )}

                {/* ── Preview ─────────────────────────────────────────── */}
                <div className="web-hd-preview" aria-label="Preview of the header buttons">
                    <span className="web-hd-preview-label">On the website</span>
                    <div className="web-hd-preview-bar">
                        {wa.visible && <span className="web-hd-btn is-wa"><WhatsAppGlyph size={15} /> {wa.label || 'Join Community'}</span>}
                        {reg.visible && (
                            <span className="web-hd-btn is-reg">
                                {reg.label || 'Register'}
                                {preview.length > 1 && <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>}
                            </span>
                        )}
                        {!wa.visible && !reg.visible && <em className="web-hd-empty">Both buttons are switched off.</em>}
                    </div>
                    {reg.visible && preview.length > 1 && (
                        <ul className="web-hd-menu">
                            {preview.map((o) => (
                                <li key={o.id}>
                                    <span><strong>{o.label}</strong>{o.note && <small>{o.note}</small>}</span>
                                    <em className={`is-${o.state}`}>{o.kind === 'link' ? 'Link' : STATE_LABELS[o.state]}</em>
                                </li>
                            ))}
                        </ul>
                    )}
                    {reg.visible && <p className="web-hd-behaviour">{behaviour}</p>}
                </div>

                <div className="ann-form evm-form cat-form">
                    {/* ── Register ──────────────────────────────────────── */}
                    <section className="cat-section">
                        <h4 className="evm-section-title">
                            Register button
                            <span className="cat-section-note">{reg.options.length}/{L.options.max} options</span>
                        </h4>
                        <div className="web-hd-grid">
                            <div className="ann-field">
                                <label htmlFor="hd-reg-label">Button text <span className="req">*</span></label>
                                <input id="hd-reg-label" type="text" maxLength={L.label.max} placeholder="Register" value={reg.label} onChange={(e) => setReg({ label: e.target.value })} />
                                {err('register.label')}
                            </div>
                            <Toggle id="hd-reg-on" checked={reg.visible} onChange={(v) => setReg({ visible: v })} label="Show the Register button" hint={reg.visible ? 'In the header on every screen size.' : 'Hidden from the header.'} />
                        </div>

                        {catalogError && <div className="ann-form-banner error" role="status"><IconAlert /><span>{catalogError}</span></div>}

                        <span className="cat-help web-gap-bottom">
                            Add what students can register for, in the order the menu lists them. Whether each one is open is read from the
                            programme’s status and the process’s registration form — you never set it here.
                        </span>

                        <div className="cat-nodes">
                            {reg.options.map((o, i) => {
                                const hidden = whyHidden(o, programs, processes);
                                const f = (name) => err(`register.options.${i}.${name}`);
                                const target = o.kind === 'program'
                                    ? programs.find((p) => p.key === o.ref)?.name
                                    : o.kind === 'process' ? processes.find((p) => p.id === o.ref)?.name : '';
                                return (
                                    <div key={o.k} className={`cat-node web-hd-option ${hidden ? 'is-off' : ''}`}>
                                        <OrderArrows index={i} count={reg.options.length} label={o.label || target || `option ${i + 1}`} onMove={(d) => setReg({ options: moveItem(reg.options, i, d) })} />
                                        <div className="cat-node-fields">
                                            <div className="web-hd-kinds" role="radiogroup" aria-label={`What option ${i + 1} opens`}>
                                                {OPTION_KINDS.map((kd) => (
                                                    <button
                                                        key={kd.value}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={o.kind === kd.value}
                                                        className={`web-hd-kind${o.kind === kd.value ? ' is-active' : ''}`}
                                                        onClick={() => setOption(i, { kind: kd.value, ref: '', url: '' })}
                                                        title={kd.hint}
                                                    >
                                                        {kd.label}
                                                    </button>
                                                ))}
                                            </div>

                                            {o.kind === 'program' && (
                                                <div className="ann-field">
                                                    <label htmlFor={`hd-ref-${o.k}`}>Programme <span className="req">*</span></label>
                                                    <select id={`hd-ref-${o.k}`} className="cat-select" value={o.ref} onChange={(e) => setOption(i, { ref: e.target.value })}>
                                                        <option value="">{catalog ? 'Choose a programme…' : 'Loading programmes…'}</option>
                                                        {registerable.map((p) => (
                                                            <option key={p.key} value={p.key}>{p.name} — {PROGRAM_STATUS[p.status] || p.status}{p.visible === false ? ' (hidden)' : ''}</option>
                                                        ))}
                                                        {o.ref && catalog && !registerable.some((p) => p.key === o.ref) && <option value={o.ref}>{o.ref} (no longer available)</option>}
                                                    </select>
                                                    {catalog && !registerable.length && <span className="cat-help">No programme has a registration intake yet — set one in Programs We Offer.</span>}
                                                    {f('ref')}
                                                </div>
                                            )}

                                            {o.kind === 'process' && (
                                                <div className="ann-field">
                                                    <label htmlFor={`hd-ref-${o.k}`}>Selection process <span className="req">*</span></label>
                                                    <select id={`hd-ref-${o.k}`} className="cat-select" value={o.ref} onChange={(e) => setOption(i, { ref: e.target.value })}>
                                                        <option value="">Choose a process…</option>
                                                        {processes.filter((p) => p.id).map((p) => (
                                                            <option key={p.id} value={p.id}>{p.name} — {PROCESS_STATE[registrationState(p.registration)]}{p.visible === false || p.unpublished ? ' (not on the website)' : ''}</option>
                                                        ))}
                                                        {o.ref && !processes.some((p) => p.id === o.ref) && <option value={o.ref}>(deleted process)</option>}
                                                    </select>
                                                    {f('ref')}
                                                </div>
                                            )}

                                            {o.kind === 'link' && (
                                                <div className="ann-field">
                                                    <label htmlFor={`hd-url-${o.k}`}>Address <span className="req">*</span> <span className="ann-optional">(opens in a new tab)</span></label>
                                                    <input id={`hd-url-${o.k}`} type="url" inputMode="url" placeholder="https://forms.gle/…" value={o.url} onChange={(e) => setOption(i, { url: e.target.value })} />
                                                    {f('url')}
                                                </div>
                                            )}

                                            <div className="web-hd-grid">
                                                <div className="ann-field">
                                                    <label htmlFor={`hd-l-${o.k}`}>
                                                        Name in the menu {o.kind === 'link' ? <span className="req">*</span> : <span className="ann-optional">(optional)</span>}
                                                    </label>
                                                    <input id={`hd-l-${o.k}`} type="text" maxLength={L.optionLabel.max} placeholder={target || (o.kind === 'link' ? 'e.g. Hackathon 2027' : 'Defaults to its name')} value={o.label} onChange={(e) => setOption(i, { label: e.target.value })} />
                                                    {f('label')}
                                                </div>
                                                <div className="ann-field">
                                                    <label htmlFor={`hd-n-${o.k}`}>Line under it <span className="ann-optional">(optional)</span></label>
                                                    <input id={`hd-n-${o.k}`} type="text" maxLength={L.optionNote.max} placeholder={o.kind === 'link' ? 'e.g. Register on the partner site' : 'Defaults to its year / subtitle'} value={o.note} onChange={(e) => setOption(i, { note: e.target.value })} />
                                                    {f('note')}
                                                </div>
                                            </div>
                                            {f('kind')}
                                            <Toggle id={`hd-on-${o.k}`} checked={o.visible} onChange={(v) => setOption(i, { visible: v })} label="Show this option" hint={o.visible ? 'In the Register menu.' : 'Kept here, not shown.'} />
                                            {hidden && o.visible && <span className="cat-help web-warn">{hidden}</span>}
                                        </div>
                                        <button type="button" className="evm-icon-btn is-danger cat-node-remove" onClick={() => setReg({ options: reg.options.filter((_, j) => j !== i) })} aria-label={`Remove option ${i + 1}`} title="Remove option"><IconX /></button>
                                    </div>
                                );
                            })}
                        </div>
                        {reg.options.length < L.options.max && (
                            <button type="button" className="dash-btn web-add" onClick={() => setReg({ options: [...reg.options, { k: k(), id: '', kind: 'program', ref: '', url: '', label: '', note: '', visible: true }] })}>
                                <IconPlus /> Add option
                            </button>
                        )}
                        {err('register.options')}
                    </section>

                    {/* ── Join Community ────────────────────────────────── */}
                    <section className="cat-section">
                        <h4 className="evm-section-title">
                            Join Community button
                            <span className="cat-section-note">the WhatsApp pop-up</span>
                        </h4>
                        <div className="web-hd-grid">
                            <div className="ann-field">
                                <label htmlFor="hd-wa-label">Button text <span className="req">*</span></label>
                                <input id="hd-wa-label" type="text" maxLength={L.label.max} placeholder="Join Community" value={wa.label} onChange={(e) => setWa({ label: e.target.value })} />
                                {err('whatsapp.label')}
                            </div>
                            <Toggle id="hd-wa-on" checked={wa.visible} onChange={(v) => setWa({ visible: v })} label="Show the Join Community button" hint={wa.visible ? 'In the header (an icon only on phones).' : 'Hidden from the header.'} />
                        </div>
                        <div className="web-hd-grid">
                            <div className="ann-field">
                                <label htmlFor="hd-wa-title">Pop-up title <span className="req">*</span></label>
                                <input id="hd-wa-title" type="text" maxLength={L.title.max} value={wa.title} onChange={(e) => setWa({ title: e.target.value })} />
                                {err('whatsapp.title')}
                            </div>
                            <div className="ann-field">
                                <label htmlFor="hd-wa-sub">Line under the title <span className="ann-optional">(optional)</span></label>
                                <input id="hd-wa-sub" type="text" maxLength={L.subtitle.max} value={wa.subtitle} onChange={(e) => setWa({ subtitle: e.target.value })} />
                                {err('whatsapp.subtitle')}
                            </div>
                        </div>

                        <h5 className="web-hd-sub">Community</h5>
                        <div className="web-hd-grid">
                            <div className="ann-field">
                                <label htmlFor="hd-wa-ctab">Tab name <span className="req">*</span></label>
                                <input id="hd-wa-ctab" type="text" maxLength={L.tab.max} value={wa.communityTab} onChange={(e) => setWa({ communityTab: e.target.value })} />
                                {err('whatsapp.communityTab')}
                            </div>
                            <div className="ann-field">
                                <label htmlFor="hd-wa-url">Community invite link <span className="ann-optional">(empty = “Link coming soon”)</span></label>
                                <input id="hd-wa-url" type="url" inputMode="url" placeholder="https://chat.whatsapp.com/…" value={wa.communityUrl} onChange={(e) => setWa({ communityUrl: e.target.value })} />
                                {err('whatsapp.communityUrl')}
                            </div>
                        </div>
                        <div className="ann-field">
                            <label htmlFor="hd-wa-ctext">Text <span className="ann-optional">(optional)</span><span className="evm-count">{(wa.communityText || '').length}/{L.text.max}</span></label>
                            <textarea id="hd-wa-ctext" rows={2} maxLength={L.text.max} value={wa.communityText} onChange={(e) => setWa({ communityText: e.target.value })} />
                            {err('whatsapp.communityText')}
                        </div>
                        <span className="cat-help">The same invite is the “Join Community” button students see after registering for a programme.</span>

                        <h5 className="web-hd-sub">
                            Groups <span className="cat-section-note">{wa.groups.length}/{L.groups.max} · a second tab · none = no second tab</span>
                        </h5>
                        {wa.groups.length > 0 && (
                            <div className="web-hd-grid">
                                <div className="ann-field">
                                    <label htmlFor="hd-wa-gtab">Tab name <span className="req">*</span></label>
                                    <input id="hd-wa-gtab" type="text" maxLength={L.tab.max} value={wa.groupsTab} onChange={(e) => setWa({ groupsTab: e.target.value })} />
                                    {err('whatsapp.groupsTab')}
                                </div>
                                <div className="ann-field">
                                    <label htmlFor="hd-wa-gtext">Text <span className="ann-optional">(optional)</span></label>
                                    <input id="hd-wa-gtext" type="text" maxLength={L.text.max} value={wa.groupsText} onChange={(e) => setWa({ groupsText: e.target.value })} />
                                    {err('whatsapp.groupsText')}
                                </div>
                            </div>
                        )}
                        <div className="web-rows">
                            {wa.groups.map((g, i) => (
                                <div key={g.k} className="web-row web-hd-group">
                                    <OrderArrows index={i} count={wa.groups.length} label={g.label || `group ${i + 1}`} onMove={(d) => setWa({ groups: moveItem(wa.groups, i, d) })} />
                                    <div className="ann-field">
                                        <label htmlFor={`hd-gl-${g.k}`}>Group name</label>
                                        <input id={`hd-gl-${g.k}`} type="text" maxLength={L.groupLabel.max} placeholder="e.g. 2nd Year WhatsApp Group" value={g.label} onChange={(e) => setGroup(i, { label: e.target.value })} />
                                        {err(`whatsapp.groups.${i}.label`)}
                                    </div>
                                    <div className="ann-field">
                                        <label htmlFor={`hd-gs-${g.k}`}>Line under it</label>
                                        <input id={`hd-gs-${g.k}`} type="text" maxLength={L.groupSub.max} placeholder="e.g. 2nd Year" value={g.sub} onChange={(e) => setGroup(i, { sub: e.target.value })} />
                                        {err(`whatsapp.groups.${i}.sub`)}
                                    </div>
                                    <div className="ann-field">
                                        <label htmlFor={`hd-gu-${g.k}`}>Invite link <span className="ann-optional">(empty = coming soon)</span></label>
                                        <input id={`hd-gu-${g.k}`} type="url" inputMode="url" placeholder="https://chat.whatsapp.com/…" value={g.url} onChange={(e) => setGroup(i, { url: e.target.value })} />
                                        {err(`whatsapp.groups.${i}.url`)}
                                    </div>
                                    <button type="button" className="evm-icon-btn is-danger" onClick={() => setWa({ groups: wa.groups.filter((_, j) => j !== i) })} aria-label={`Remove group ${i + 1}`} title="Remove"><IconX /></button>
                                </div>
                            ))}
                        </div>
                        {wa.groups.length < L.groups.max && (
                            <button type="button" className="dash-btn web-add" onClick={() => setWa({ groups: [...wa.groups, { k: k(), id: '', label: '', sub: '', url: '' }] })}><IconPlus /> Add group</button>
                        )}
                        {err('whatsapp.groups')}
                    </section>

                    <div className="ann-form-footer evm-footer web-sticky-footer">
                        <span className="ann-form-hint">{dirty ? 'Unsaved changes.' : 'Everything here is live on the website.'}</span>
                        {dirty && <button type="button" className="dash-btn" disabled={saving} onClick={() => { setForm(toForm(header)); setErrors({}); setDirty(false); setBanner(null); }}>Discard</button>}
                        <button type="button" className="dash-btn dash-btn--primary" disabled={saving || !dirty} onClick={save}>{saving ? 'Saving…' : 'Save Header'}</button>
                    </div>
                </div>
            </div>
        </div>
    );
}
