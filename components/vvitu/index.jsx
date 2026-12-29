'use client'
import React, { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import VvituHeader from './vvitu-header';
import WhoWeAre from './who-we-are';
import Programs from './programs';
import Courses from './courses';
import SelectionProcess from './selection-process';
// "Moments That Define Us" and "Meet Our Team" were ported from the NGI ×
// ToriiMinds site. Both are managed from the admin panel (Admin → Events,
// Admin → Team) and stored in MongoDB.
import Events from './events';
import Team from './team';
import VvituFooter from './vvitu-footer';
import RegistrationModal from './registration-modal';
import AnnouncementModal from './announcement-modal';
import WhatsAppCommunityModal from './whatsapp-community-modal';
import { resolveRegisterOptions } from '../../lib/header-schema';

// A selection process's form, opened from the header's Register menu. Loaded
// only when someone picks one (the Selection Process section has its own).
const ProcessRegisterModal = dynamic(() => import('./process-register-modal'), { ssr: false });

// `catalog` — programmes, course cards and intake status from Admin →
// Programs & Courses, read on the server by app/page.jsx (lib/catalog-view.js
// toSiteCatalog has the shape).
// `site` — Admin → Website: `hidden` section keys, the `hero` (Who We Are) and
// the visible selection `processes` (lib/site-view.js toSiteContent). A hidden
// section is not rendered at all, and the header and footer drop its link, so
// nothing on the page points at a section that is not there.
const VvituMain = ({ catalog, site }) => {
    const hidden = new Set(site?.hidden || []);
    const shows = (key) => !hidden.has(key);
    const [isRegisterOpen, setIsRegisterOpen] = useState(false);
    // Which intake the form should open on. A program card passes its key; the
    // header / hero buttons pass nothing (or a click event) and get the default.
    const [registerProgram, setRegisterProgram] = useState(null);
    const [isAnnouncementOpen, setIsAnnouncementOpen] = useState(false);
    const [isWhatsAppOpen, setIsWhatsAppOpen] = useState(false);
    // The live announcement now comes from the admin dashboard, not a hardcoded
    // file — null until it's fetched (or if nothing is currently published).
    // Every live announcement (newest first) — the pop-up turns through them.
    const [announcements, setAnnouncements] = useState([]);
    // Admin → Website → Header: the Register and Join Community buttons.
    const header = site?.header || null;
    const processes = site?.processes || [];
    const registerOptions = useMemo(
        () => resolveRegisterOptions(header?.register, { programs: catalog.programs, intakes: catalog.intakes, processes }),
        [header, catalog.programs, catalog.intakes, processes]
    );
    const [headerProcess, setHeaderProcess] = useState(null);

    // Always land on the hero on load/refresh. Two things are handled here:
    // 1) Disable the browser's scroll restoration so a refresh doesn't drop the
    //    user back to wherever they were (e.g. the footer/contact section).
    // 2) The Courses section renders full-height on the server and then collapses
    //    on mount, shifting lower sections up — resetting to top avoids the page
    //    settling on the wrong section after that shift.
    useEffect(() => {
        if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
            window.history.scrollRestoration = 'manual';
        }
        window.scrollTo(0, 0);
    }, []);

    // Every live announcement, from the admin dashboard. Shown to everyone who
    // opens the site, on every visit (2026-12-28 — an announcement is meant to
    // be seen, so it no longer stays away once dismissed). The bell in the
    // header brings it back after "Got it".
    //
    // Scheduled ones (Admin → Announcements → Schedule) appear at their time:
    // the server says when the next start / end is due (`nextChangeAt`), and a
    // page left open fetches again then — a NEW announcement opens the pop-up.
    useEffect(() => {
        let cancelled = false;
        let timer = null;
        let seen = new Set();
        const load = async (first) => {
            try {
                const res = await fetch('/api/announcements/active', { cache: 'no-store' });
                const json = await res.json();
                if (cancelled) return;
                const list = json?.announcements?.length ? json.announcements : json?.announcement ? [json.announcement] : [];
                const fresh = list.some((a) => !seen.has(a.id));
                seen = new Set(list.map((a) => a.id));
                setAnnouncements(list);
                if (list.length && (first || fresh)) window.setTimeout(() => { if (!cancelled) setIsAnnouncementOpen(true); }, first ? 600 : 0);
                if (!list.length) setIsAnnouncementOpen(false);
                const next = json?.nextChangeAt ? new Date(json.nextChangeAt).getTime() - Date.now() : null;
                // Within a day (a longer wait just reloads on the next visit); a
                // second late, so the server's clock has certainly passed it.
                if (next !== null && next > 0 && next < 24 * 60 * 60 * 1000) timer = window.setTimeout(() => load(false), next + 1000);
            } catch { /* no announcement — fail silently, nothing to show */ }
        };
        load(true);
        return () => { cancelled = true; if (timer) window.clearTimeout(timer); };
    }, []);

    const handleOpenRegister = (programKey) => {
        setRegisterProgram(typeof programKey === 'string' ? programKey : null);
        setIsRegisterOpen(true);
    };
    const handleCloseRegister = () => setIsRegisterOpen(false);

    const handleOpenAnnouncement = () => setIsAnnouncementOpen(true);
    const handleCloseAnnouncement = () => setIsAnnouncementOpen(false);

    // One of the Register button's options: a programme intake, a selection
    // process's own form, or an outside link.
    const handleRegisterOption = (option) => {
        if (option.kind === 'program') handleOpenRegister(option.ref);
        else if (option.kind === 'process') setHeaderProcess(processes.find((p) => p.id === option.ref) || null);
        else if (option.kind === 'link') window.open(option.url, '_blank', 'noopener,noreferrer');
    };

    const handleOpenWhatsApp = () => setIsWhatsAppOpen(true);
    const handleCloseWhatsApp = () => setIsWhatsAppOpen(false);

    // From the announcement pop-up: dismiss it first, then surface the community
    // chooser so the two modals never stack on top of each other.
    const handleJoinCommunityFromAnnouncement = () => {
        handleCloseAnnouncement();
        setIsWhatsAppOpen(true);
    };

    return (
        <div className="vvitu-landing">
            <VvituHeader
                onOpenRegister={handleOpenRegister}
                onOpenAnnouncements={handleOpenAnnouncement}
                onOpenWhatsApp={handleOpenWhatsApp}
                announcementCount={announcements.length}
                hiddenSections={site?.hidden}
                register={header?.register}
                registerOptions={registerOptions}
                onRegisterOption={handleRegisterOption}
                whatsapp={header?.whatsapp}
            />
            {shows('who-we-are') && <WhoWeAre hero={site?.hero} hiddenSections={site?.hidden} onOpenRegister={handleOpenRegister} />}
            {shows('programs') && <Programs programs={catalog.programs} onOpenRegister={handleOpenRegister} />}
            {shows('courses') && (
                <Courses
                    cards={catalog.courseCards}
                    programs={catalog.programs}
                    coursesByKey={catalog.coursesByKey}
                    onOpenRegister={handleOpenRegister}
                />
            )}
            {shows('selection-process') && <SelectionProcess processes={site?.processes} />}
            {/* Every section has an entry in navItems
                (components/vvitu/vvitu-header.jsx) and navLinks
                (components/vvitu/vvitu-footer.jsx); both filter on
                hiddenSections. Removing a section from the code means removing
                its two nav entries in the same change. */}
            {shows('events') && <Events />}
            {shows('team') && <Team />}
            <div id="contact">
                <VvituFooter hiddenSections={site?.hidden} />
            </div>

            {/* Student Registration Modal Pop-up */}
            <RegistrationModal
                isOpen={isRegisterOpen}
                onClose={handleCloseRegister}
                initialProgramKey={registerProgram}
                intakes={catalog.intakes}
                communityUrl={header?.whatsapp?.communityUrl}
            />

            {headerProcess && (
                <ProcessRegisterModal process={headerProcess} onClose={() => setHeaderProcess(null)} />
            )}

            {/* Announcement Pop-up (auto-opens once; reopen via header bell) */}
            <AnnouncementModal
                isOpen={isAnnouncementOpen}
                onClose={handleCloseAnnouncement}
                onJoinCommunity={handleJoinCommunityFromAnnouncement}
                announcements={announcements}
            />

            {/* WhatsApp community chooser (Community + Year-wise Groups tabs) */}
            <WhatsAppCommunityModal
                isOpen={isWhatsAppOpen}
                onClose={handleCloseWhatsApp}
                config={header?.whatsapp}
            />
        </div>
    );
};

export default VvituMain;
