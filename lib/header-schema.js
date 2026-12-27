// Admin → Website → Header: the two buttons in the site header — "Register"
// and "Join Community" — as one document. PURE (no database, no React), so the
// admin form, the API and the landing page all read the same rules.
//
// Stored in vvitu_settings as { _id: 'site-header', register, whatsapp }.
// With no document yet the header behaves exactly as it always has: Register
// opens the programme registration form on its default intake, and the
// community pop-up shows the links written in lib/site-config.js — those
// constants are now only the SEED and the FALLBACK.
//
// ── Register ────────────────────────────────────────────────────────────────
// The admin picks what the button offers, in order. Each option is one of:
//   program  a programme from Programs We Offer that has a registration intake
//            → opens the programme registration form on that intake
//   process  a selection process whose registration form is switched on
//            → opens that process's own form (process-register-modal.jsx)
//   link     any https:// address (a Google Form, a partner page…), new tab
// Zero options → the button keeps its old behaviour; one → the button goes
// straight to it; two or more → it opens a small menu of them. Whether each
// one is open is never typed in: it is read live from the programme's status
// and the process's registration state (resolveRegisterOptions).
//
// ── Join Community ──────────────────────────────────────────────────────────
// The pop-up's wording, the community invite, and any number of groups (the
// second tab). Links are run through parseWhatsAppLink, so only WhatsApp's own
// addresses are ever saved — the button can never send a student elsewhere.

import { parseWhatsAppLink } from './process-form-schema';
import {
    WHATSAPP_COMMUNITY_URL,
    WHATSAPP_YEAR_GROUPS,
    isWhatsAppLinkReady,
} from './site-config';

export const HEADER_LIMITS = {
    label: { min: 1, max: 24 },
    optionLabel: { min: 0, max: 60 },
    optionNote: { min: 0, max: 90 },
    options: { max: 8 },
    title: { min: 1, max: 60 },
    subtitle: { min: 0, max: 140 },
    text: { min: 0, max: 280 },
    tab: { min: 1, max: 30 },
    groups: { max: 12 },
    groupLabel: { min: 1, max: 60 },
    groupSub: { min: 0, max: 60 },
};

export const OPTION_KINDS = [
    { value: 'program', label: 'Programme', hint: 'Opens the programme registration form' },
    { value: 'process', label: 'Selection process', hint: 'Opens the process’s own registration form' },
    { value: 'link', label: 'Link', hint: 'Any https:// address, in a new tab' },
];
const KIND_VALUES = OPTION_KINDS.map((k) => k.value);

/** The header as it was before it was editable — what an empty database shows. */
export const BUILTIN_HEADER = {
    register: { visible: true, label: 'Register', options: [] },
    whatsapp: {
        visible: true,
        label: 'Join Community',
        title: 'Join our WhatsApp Community',
        subtitle: 'Announcements, results & peer discussions — all in one place.',
        communityTab: 'Community',
        communityText: 'The official community for all program-wide updates — exam schedules, results and important notices reach you here first.',
        communityUrl: isWhatsAppLinkReady(WHATSAPP_COMMUNITY_URL) ? WHATSAPP_COMMUNITY_URL : '',
        groupsTab: 'Year-wise Groups',
        groupsText: 'Prefer batch-specific updates? Join your year’s group below.',
        // A group with no link yet still shows, as "Link coming soon".
        groups: WHATSAPP_YEAR_GROUPS.map((g) => ({
            id: g.id,
            label: g.label,
            sub: g.groupName || g.year || '',
            url: isWhatsAppLinkReady(g.url) ? g.url : '',
        })),
    },
};

const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const asArray = (v) => (Array.isArray(v) ? v : []);
const newId = () => Math.random().toString(36).slice(2, 10);
const ID_RE = /^[a-z0-9-]{1,40}$/i;

/** A header record with every field present (an older or partial record fills from the built-in). */
export function headerWithDefaults(raw) {
    const b = BUILTIN_HEADER;
    const r = raw?.register || {};
    const w = raw?.whatsapp || {};
    return {
        register: {
            visible: r.visible !== false,
            label: r.label || b.register.label,
            options: asArray(r.options),
        },
        whatsapp: {
            visible: w.visible !== false,
            label: w.label || b.whatsapp.label,
            title: w.title || b.whatsapp.title,
            subtitle: typeof w.subtitle === 'string' ? w.subtitle : b.whatsapp.subtitle,
            communityTab: w.communityTab || b.whatsapp.communityTab,
            communityText: typeof w.communityText === 'string' ? w.communityText : b.whatsapp.communityText,
            communityUrl: typeof w.communityUrl === 'string' ? w.communityUrl : b.whatsapp.communityUrl,
            groupsTab: w.groupsTab || b.whatsapp.groupsTab,
            groupsText: typeof w.groupsText === 'string' ? w.groupsText : b.whatsapp.groupsText,
            groups: Array.isArray(w.groups) ? w.groups : b.whatsapp.groups,
        },
    };
}

const lengthError = (what, value, { min, max }, required = true) => {
    if (required && value.length < Math.max(1, min)) return `Please enter the ${what}.`;
    if (value.length > max) return `The ${what} can be at most ${max} characters.`;
    return null;
};

/** An https:// address for a "link" option. Returns { url } or { error }. */
export function parseOptionUrl(raw) {
    const text = clean(raw).replace(/\s+/g, '');
    if (!text) return { error: 'Please paste the address the option should open.' };
    let u;
    try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { u = null; }
    if (!u || u.protocol !== 'https:' || u.username || u.password) return { error: 'Use a full https:// address.' };
    if (u.href.length > 500) return { error: 'That address is too long.' };
    return { url: u.href };
}

/**
 * Checks what the admin sends. Returns { ok, errors, value }; error keys match
 * the form's fields ('register.options.2.url', 'whatsapp.groups.0.url', …).
 * Whether a programme / process option points at something that still exists
 * is checked against the database by the API, not here.
 */
export function validateHeader(raw = {}) {
    const L = HEADER_LIMITS;
    const errors = {};
    const put = (key, msg) => { if (msg && !errors[key]) errors[key] = msg; };
    const r = raw.register || {};
    const w = raw.whatsapp || {};

    // ── Register ──
    const regLabel = clean(r.label);
    put('register.label', lengthError('button text', regLabel, L.label));
    const rawOptions = asArray(r.options);
    if (rawOptions.length > L.options.max) put('register.options', `At most ${L.options.max} options.`);
    const seen = new Set();
    const options = rawOptions.slice(0, L.options.max).map((o, i) => {
        const k = (f) => `register.options.${i}.${f}`;
        const kind = KIND_VALUES.includes(o?.kind) ? o.kind : '';
        if (!kind) put(k('kind'), 'Choose what this option opens.');
        const label = clean(o?.label);
        const note = clean(o?.note);
        put(k('label'), lengthError('option name', label, L.optionLabel, kind === 'link'));
        put(k('note'), lengthError('line under the name', note, L.optionNote, false));
        const ref = clean(o?.ref);
        let url = '';
        if (kind === 'link') {
            const parsed = parseOptionUrl(o?.url);
            if (parsed.error) put(k('url'), parsed.error);
            else url = parsed.url;
        } else if (kind && !ref) {
            put(k('ref'), kind === 'program' ? 'Choose the programme.' : 'Choose the selection process.');
        } else if (kind && seen.has(`${kind}:${ref}`)) {
            put(k('ref'), 'This one is already in the list.');
        }
        if (kind && kind !== 'link') seen.add(`${kind}:${ref}`);
        const id = ID_RE.test(String(o?.id || '')) ? String(o.id) : newId();
        return {
            id,
            kind,
            ...(kind === 'link' ? { url } : { ref }),
            ...(label ? { label } : {}),
            ...(note ? { note } : {}),
            visible: o?.visible !== false,
        };
    });

    // ── Join Community ──
    const waLabel = clean(w.label);
    put('whatsapp.label', lengthError('button text', waLabel, L.label));
    const title = clean(w.title);
    put('whatsapp.title', lengthError('pop-up title', title, L.title));
    const subtitle = clean(w.subtitle);
    put('whatsapp.subtitle', lengthError('line under the title', subtitle, L.subtitle, false));
    const communityTab = clean(w.communityTab);
    put('whatsapp.communityTab', lengthError('first tab name', communityTab, L.tab));
    const communityText = clean(w.communityText);
    put('whatsapp.communityText', lengthError('community text', communityText, L.text, false));
    const community = parseWhatsAppLink(w.communityUrl);
    if (community.error) put('whatsapp.communityUrl', community.error);
    const groupsTab = clean(w.groupsTab);
    const groupsText = clean(w.groupsText);
    const rawGroups = asArray(w.groups);
    if (rawGroups.length > L.groups.max) put('whatsapp.groups', `At most ${L.groups.max} groups.`);
    const groups = rawGroups.slice(0, L.groups.max).map((g, i) => {
        const k = (f) => `whatsapp.groups.${i}.${f}`;
        const label = clean(g?.label);
        const sub = clean(g?.sub);
        put(k('label'), lengthError('group name', label, L.groupLabel));
        put(k('sub'), lengthError('line under the group name', sub, L.groupSub, false));
        const link = parseWhatsAppLink(g?.url);
        if (link.error) put(k('url'), link.error);
        return { id: ID_RE.test(String(g?.id || '')) ? String(g.id) : newId(), label, sub, url: link.url || '' };
    });
    if (groups.length) {
        put('whatsapp.groupsTab', lengthError('second tab name', groupsTab, L.tab));
        put('whatsapp.groupsText', lengthError('groups text', groupsText, L.text, false));
    }

    const ok = Object.keys(errors).length === 0;
    return {
        ok,
        errors,
        value: ok ? {
            register: { visible: r.visible !== false, label: regLabel, options },
            whatsapp: {
                visible: w.visible !== false,
                label: waLabel,
                title,
                subtitle,
                communityTab,
                communityText,
                communityUrl: community.url || '',
                groupsTab: groupsTab || BUILTIN_HEADER.whatsapp.groupsTab,
                groupsText,
                groups,
            },
        } : null,
    };
}

// ── What the page shows ─────────────────────────────────────────────────────

/** 'open' | 'hold' | 'closed' | 'soon' for a programme on the site (catalog.programs entry). */
function programState(p, intakes) {
    if (!p) return null;
    if (p.comingSoon) return 'soon';
    const live = p.registrationKey && intakes?.[p.registrationKey];
    return live?.open ? 'open' : 'closed';
}

/**
 * The Register button's options as the page shows them, in the admin's order.
 * `catalog` is the page's catalogue (programs + intakes), `processes` the
 * visible selection processes (toSiteProcess shape). An option whose programme
 * or process is gone, hidden, or has nothing to register for is left out —
 * the button never offers something that leads nowhere.
 *   → [{ id, kind, ref, url, label, note, state }]
 */
export function resolveRegisterOptions(register, { programs = [], intakes = {}, processes = [] } = {}) {
    const out = [];
    for (const o of asArray(register?.options)) {
        if (o.visible === false) continue;
        if (o.kind === 'program') {
            const p = programs.find((x) => x.id === o.ref);
            if (!p || p.visible === false || !p.registrationKey) continue;
            out.push({ id: o.id, kind: 'program', ref: p.registrationKey, label: o.label || p.name, note: o.note || p.year || '', state: programState(p, intakes) });
        } else if (o.kind === 'process') {
            const p = processes.find((x) => x.id === o.ref);
            const state = p?.registration?.state;
            if (!p || !state || state === 'off') continue;
            out.push({ id: o.id, kind: 'process', ref: p.id, label: o.label || p.name, note: o.note || p.subtitle || '', state });
        } else if (o.kind === 'link' && o.url) {
            out.push({ id: o.id, kind: 'link', url: o.url, label: o.label || 'Register', note: o.note || '', state: 'open' });
        }
    }
    return out;
}

/** The header document as the landing page receives it. */
export function toSiteHeader(raw) {
    const h = headerWithDefaults(raw);
    return {
        register: h.register,
        whatsapp: {
            ...h.whatsapp,
            communityUrl: isWhatsAppLinkReady(h.whatsapp.communityUrl) ? h.whatsapp.communityUrl : '',
            groups: h.whatsapp.groups.map(({ id, label, sub, url }) => ({ id, label, sub: sub || '', url: isWhatsAppLinkReady(url) ? url : '' })),
        },
    };
}

export const STATE_LABELS = { open: 'Open', hold: 'Opens soon', closed: 'Closed', soon: 'Coming soon' };
