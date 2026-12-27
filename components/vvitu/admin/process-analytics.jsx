'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAdmin } from './admin-context';
import Segmented from '../dashboard/coding/segmented';
import { RegistrationsTrend, ChoiceBar, ProcessShareDonut, EligibleByBranch } from '../dashboard/dashboard-charts';
import { RANGES, RANGE_LABELS, formatDateTime } from '../dashboard/dashboard-theme';
import { IconDownload, IconRefresh, IconAlert, IconUsers, IconCalendar, IconTrend, IconFunnel } from '../dashboard/dashboard-icons';

// Admin → Analytics → Selection processes.
//
// Registrations for every selection process's own form (built in Admin →
// Website → Selection Process), next to the programme intake on the same page.
// One process at a time or all of them together; the range and the process
// live in the URL (?view=processes&process=&range=) like the programme view.
//
// Figures come from /api/admin/registrations/processes, which reads the same
// rows as the process's Registrations screen, so the two never disagree. The
// Excel buttons are that screen's own downloads.

const ALL = 'all';
const AUTO_REFRESH_MS = 30000;
const num = (v) => Number(v || 0).toLocaleString('en-IN');

const STATE = {
    open: { label: 'Registrations open', chip: 'cp-chip--green' },
    hold: { label: 'On hold', chip: 'cp-chip--gold' },
    closed: { label: 'Closed', chip: 'cp-chip--slate' },
    off: { label: 'No form', chip: 'cp-chip--slate' },
};

function Kpis({ tiles }) {
    return (
        <div className="dash-kpis">
            {tiles.map((t, i) => (
                <div key={t.label} className={`dash-kpi${i === 0 ? ' dash-kpi--accent' : ''}`}>
                    <div className="dash-kpi-label"><span className="dash-kpi-icon">{t.icon}</span>{t.label}</div>
                    <div className="dash-kpi-value">{t.value}</div>
                    <div className="dash-kpi-foot">{t.foot}</div>
                </div>
            ))}
        </div>
    );
}

export default function ProcessAnalytics({ range, onRange, autoRefresh, initialProcess, onProcessChange, onTotal }) {
    const { unauthorized } = useAdmin();
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [process, setProcess] = useState(initialProcess || ALL);
    const requestRef = useRef(0);
    // Kept in a ref: the parent passes a fresh function each render, and it must
    // not re-trigger the fetch.
    const onTotalRef = useRef(onTotal);
    onTotalRef.current = onTotal;

    const load = useCallback(async ({ silent = false } = {}) => {
        const request = ++requestRef.current;
        if (!silent) setLoading(true);
        try {
            const res = await fetch(`/api/admin/registrations/processes?range=${range}`, { cache: 'no-store' });
            if (res.status === 401) { unauthorized(); return; }
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.message || 'Could not load the selection-process analytics.');
            if (request !== requestRef.current) return;
            setData(json);
            setError('');
            onTotalRef.current?.(json.totals.total);
        } catch (e) {
            if (request === requestRef.current) setError(e.message || 'Something went wrong.');
        } finally {
            if (request === requestRef.current) setLoading(false);
        }
    }, [range, unauthorized]);

    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        if (!autoRefresh) return undefined;
        const id = setInterval(() => load({ silent: true }), AUTO_REFRESH_MS);
        return () => clearInterval(id);
    }, [autoRefresh, load]);

    const pick = (key) => { setProcess(key); onProcessChange?.(key); };

    const processes = data?.processes || [];
    // A process removed since the link was shared falls back to "All".
    const current = process === ALL ? null : processes.find((p) => p.id === process) || null;
    const shownRange = RANGE_LABELS[data?.range] || 'All time';

    const options = [
        { key: ALL, label: 'All processes', count: data ? data.totals.total : undefined },
        ...processes.map((p) => ({ key: p.id, label: p.name, count: p.total, title: STATE[p.state]?.label })),
    ];

    return (
        <>
            <div className={`cp-scope ad-scope${loading ? ' is-loading' : ''}`} role="group" aria-label="Selection process and range">
                <span className="cp-scope__label"><IconFunnel aria-hidden="true" /> Process</span>
                <Segmented id="ad-process" tone="brand" label="Selection process" value={current ? current.id : ALL} onChange={pick} options={options} />
                <div className="cp-scope__tools">
                    <Segmented id="ad-prange" size="sm" label="Range" value={range} onChange={onRange} options={RANGES.map((r) => ({ key: r.key, label: r.label, title: RANGE_LABELS[r.key] }))} />
                    <button type="button" className={`cp-btn cp-btn--ghost cp-btn--compact${loading ? ' is-spinning' : ''}`} onClick={() => load()} disabled={loading} aria-label="Refresh">
                        <IconRefresh /> <span className="cp-btn__text">Refresh</span>
                    </button>
                </div>
                <span className="cp-scope__note" aria-live="polite">
                    {data
                        ? `${num(current ? current.inRange : data.totals.inRange)} registration${(current ? current.inRange : data.totals.inRange) === 1 ? '' : 's'} · ${shownRange.toLowerCase()} · updated ${formatDateTime(data.generatedAt)}`
                        : 'Loading…'}
                </span>
            </div>

            {error && (
                <div className="dash-card ad-error" role="alert">
                    <span className="ad-error__icon"><IconAlert /></span>
                    <span>{error}</span>
                </div>
            )}

            {!data && !error && (
                <div className="dash-kpis">{[0, 1, 2, 3].map((i) => <div key={i} className="dash-skeleton" style={{ height: 128 }} />)}</div>
            )}

            {data && !processes.length && (
                <div className="dash-card ad-empty">
                    <h3 className="dash-card-title">No selection-process registrations yet</h3>
                    <p className="dash-card-sub">
                        A process shows here once its registration form is switched on. Build the form in{' '}
                        <Link href="/admin/website?tab=processes">Website → Selection Process</Link>.
                    </p>
                </div>
            )}

            {data && processes.length > 0 && (
                <div key={`${current ? current.id : ALL}|${data.range}`} className={`ad-report${loading ? ' is-stale' : ''}`}>
                    {current ? <OneProcess p={current} rangeLabel={shownRange} /> : <AllProcesses data={data} pick={pick} />}
                </div>
            )}
        </>
    );
}

function AllProcesses({ data, pick }) {
    const t = data.totals;
    return (
        <>
            <Kpis tiles={[
                { icon: <IconUsers />, label: `Registrations (${RANGE_LABELS[data.range] || 'All time'})`, value: num(t.inRange), foot: data.range === 'all' ? 'Across every selection process' : `${num(t.total)} all-time` },
                { icon: <IconCalendar />, label: 'Today', value: num(t.today), foot: 'Since midnight (IST)' },
                { icon: <IconTrend />, label: 'Last 7 days', value: num(t.week), foot: `${t.total ? Math.round((t.week / t.total) * 100) : 0}% of all` },
                { icon: <IconFunnel />, label: 'Processes', value: `${t.open} / ${t.processes}`, foot: 'Open now · with a form' },
            ]} />

            <div className="dash-section-head"><h2>Trends & distribution</h2></div>
            <div className="dash-grid">
                <RegistrationsTrend data={data.timeSeries} span={7} />
                <ProcessShareDonut data={data.byProcess} span={5} />
            </div>

            <div className="dash-section-head"><h2>Every process</h2></div>
            <div className="dash-grid">
                <div className="dash-card dash-table-card">
                    <div className="dash-table-scroll">
                        <table className="dash-table ad-ptable">
                            <thead>
                                <tr>
                                    <th>Process</th><th>Registration</th><th className="is-num">All-time</th><th className="is-num">In range</th>
                                    <th className="is-num">Today</th><th className="is-num">7 days</th><th className="is-num">Of eligible</th><th aria-label="Open" />
                                </tr>
                            </thead>
                            <tbody>
                                {data.processes.map((p) => (
                                    <tr key={p.id}>
                                        <td className="dash-td-name">{p.name}{!p.onSite && <small className="ad-ptable-note">not on the website</small>}</td>
                                        <td><span className={`cp-chip ${STATE[p.state]?.chip || 'cp-chip--slate'}`}>{STATE[p.state]?.label || p.state}</span></td>
                                        <td className="is-num">{num(p.total)}</td>
                                        <td className="is-num">{num(p.inRange)}</td>
                                        <td className="is-num">{num(p.today)}</td>
                                        <td className="is-num">{num(p.week)}</td>
                                        <td className="is-num">{p.mode === 'eligibility' ? `${num(p.registeredOnList)} / ${num(p.eligible)} · ${p.rate}%` : '—'}</td>
                                        <td><button type="button" className="dash-btn ad-ptable-open" onClick={() => pick(p.id)}>Details</button></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </>
    );
}

function OneProcess({ p, rangeLabel }) {
    const eligibility = p.mode === 'eligibility';
    const xlsx = (view) => `/api/admin/site/processes/${p.id}/registrations?format=xlsx&view=${view}`;
    // When the branch is itself a choice question it is charted under Answers,
    // so the separate branch chart would only repeat it.
    const branchAsked = p.fields.some((f) => f.id === 'branch' || /\b(branch|department|dept|stream)\b/i.test(f.label));
    const showBranch = !eligibility && !branchAsked;
    return (
        <>
            <section className="ad-progcard" aria-label={`${p.name} summary`}>
                <div className="ad-progcard__main">
                    <p className="ad-progcard__eyebrow">Selection process · {eligibility ? 'eligible candidates only' : 'open registration'}</p>
                    <h2 className="ad-progcard__title">{p.name}</h2>
                    {p.subtitle && <p className="ad-progcard__badge">{p.subtitle}</p>}
                    <div className="ad-pactions">
                        <a className="cp-btn cp-btn--primary cp-btn--compact" href={xlsx('registered')}><IconDownload /> <span className="cp-btn__text">Registered (Excel)</span></a>
                        {eligibility && <a className="cp-btn cp-btn--ghost cp-btn--compact" href={xlsx('comparison')}><IconDownload /> <span className="cp-btn__text">Eligible vs registered</span></a>}
                        <Link className="cp-btn cp-btn--ghost cp-btn--compact" href="/admin/website?tab=processes"><span className="cp-btn__text">Open the process</span></Link>
                    </div>
                </div>
                <dl className="ad-progcard__facts">
                    <div><dt>Registrations</dt><dd>{num(p.total)}</dd></div>
                    <div><dt>In this range</dt><dd>{num(p.inRange)}</dd></div>
                    {eligibility && <div><dt>Of eligible</dt><dd>{p.rate}%</dd></div>}
                    <div>
                        <dt>Registration</dt>
                        <dd><span className={`cp-chip ${STATE[p.state]?.chip || 'cp-chip--slate'}`}>{STATE[p.state]?.label || p.state}</span></dd>
                    </div>
                </dl>
            </section>

            <Kpis tiles={[
                { icon: <IconUsers />, label: `Registered (${rangeLabel})`, value: num(p.inRange), foot: rangeLabel === 'All time' ? 'Every registration to date' : `${num(p.total)} all-time` },
                { icon: <IconCalendar />, label: 'Today', value: num(p.today), foot: 'Since midnight (IST)' },
                { icon: <IconTrend />, label: 'Last 7 days', value: num(p.week), foot: p.lastAt ? `Last one ${formatDateTime(p.lastAt)}` : 'None yet' },
                eligibility
                    ? { icon: <IconFunnel />, label: 'Eligible → registered', value: `${num(p.registeredOnList)} / ${num(p.eligible)}`, foot: `${p.rate}% of the list · ${num(p.eligible - p.registeredOnList)} still to register` }
                    : { icon: <IconFunnel />, label: 'Branches', value: num(p.byBranch.length), foot: 'With at least one registration' },
            ]} />

            <div className="dash-section-head"><h2>Trends & distribution</h2></div>
            <div className="dash-grid">
                <RegistrationsTrend data={p.timeSeries} span={showBranch ? 7 : 12} />
                {showBranch && <ChoiceBar title="Registrations by branch" data={p.byBranch} span={5} />}
                {eligibility && <EligibleByBranch data={p.branches} span={12} />}
            </div>

            {p.fields.length > 0 && (
                <>
                    <div className="dash-section-head">
                        <h2>Answers</h2>
                        <span className="dash-section-tag dash-section-tag--quiet">Every choice question on the form</span>
                    </div>
                    <div className="dash-grid">
                        {p.fields.map((f) => (
                            <ChoiceBar key={f.id} title={f.label} sub={f.type === 'checkboxes' ? 'Students could pick several' : 'One answer per student'} data={f.data} span={p.fields.length === 1 ? 12 : 6} />
                        ))}
                    </div>
                </>
            )}
            {p.truncated && <p className="ad-ptable-note">Only the latest 20,000 registrations are counted.</p>}
        </>
    );
}
