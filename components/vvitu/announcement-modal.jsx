'use client'
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion, useAnimationControls } from 'framer-motion';

// The announcement pop-up — every LIVE announcement (Admin → Announcements),
// shown to everyone who opens the site, on every visit.
//
//   1 announcement   the poster on its own, no controls
//   2                a card that FLIPS between them (front and back)
//   3, 4, 5…         a prism that TURNS: a triangle for three, a square box for
//                    four, a pentagon for five — one poster per face
//
// It turns by itself every 3 seconds, round and round, and the arrows (or ← →,
// or a swipe) turn it by hand — the timer simply restarts from the new face.
// The motion is the same as the selection-process carousel: the prism's faces
// are pushed out by the apothem, (width / 2) / tan(π / N), written as a
// multiple of --annx-face-w so one number works at every screen size, and the
// whole prism is pulled back by the same amount so the front face lands at
// exactly its drawn size. `turn` only counts up or down, never wraps, so the
// last-to-first step keeps turning the same way.
//
// Made to be noticed: a pulsing "Announcement" badge, a spotlight behind the
// card, a slowly turning glow around the front face, and a little "breath"
// (the card dips back and comes forward) on every turn.
//
// Any poster size or shape works. One announcement gets a card cut to its own
// shape (its width / height come from the server); with several, every face
// is the 3:4 portrait frame most posters use, and a poster of another shape is
// shown whole in a frame of its own shape, centred on the face — never cropped,
// and with nothing coloured round it while it turns. Phones get the
// 4:5 mobile poster when the admin uploaded one (<picture><source media>), so
// the right artwork is chosen before first paint.
//
// Under prefers-reduced-motion nothing turns by itself and a change of face is
// a plain cross-fade.

const MOBILE_POSTER_QUERY = '(max-width: 600px)'; // must match the SCSS breakpoint
const TURN_MS = 3000;

const Megaphone = () => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m3 11 18-5v12L3 14v-3z" /><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
    </svg>
);
const Arrow = ({ dir }) => (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {dir === 'left' ? <path d="M15 6l-6 6 6 6" /> : <path d="M9 6l6 6-6 6" />}
    </svg>
);
const WhatsApp = () => (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
);

/**
 * One announcement on one face of the card / prism.
 *
 * The face is only a transparent slot; the poster's own FRAME sits in the
 * middle of it, cut to the poster's shape (its ratio from the server, the
 * phone poster's on phones). So when the card flips or the prism turns, all
 * that moves is the poster, its shadow and its glow — never a coloured
 * rectangle round it. The glow and the "turned away" shade belong to the frame
 * for the same reason: they turn and breathe with the poster.
 */
function Face({ a, front }) {
    const shaped = !!a.ratio;
    const frameStyle = shaped
        ? { '--annx-cr': a.ratio, '--annx-cr-m': a.mobileImage ? (a.mobileRatio || a.ratio) : a.ratio }
        : undefined;
    return (
        <div className="vvitu-annx-frame" style={frameStyle}>
            {/* A glow that slowly turns round the poster — on the front face only. */}
            <span className="vvitu-annx-glow" aria-hidden="true" />
            <article className={`vvitu-annx-card${shaped ? '' : ' has-backdrop'}`} aria-hidden={front ? undefined : 'true'}>
                {/* Only an announcement saved before posters carried their size has
                    no shape: it keeps the 3:4 frame, the poster shown whole over a
                    blurred copy of itself. */}
                {!shaped && <span className="vvitu-annx-backdrop" style={{ backgroundImage: `url("${a.image}")` }} aria-hidden="true" />}
                <picture className="vvitu-annx-poster">
                    {a.mobileImage && <source media={MOBILE_POSTER_QUERY} srcSet={a.mobileImage} />}
                    <img src={a.image} alt={a.title || (a.exclusiveFor ? `Announcement for ${a.exclusiveFor}` : 'Announcement')} draggable="false" />
                </picture>
                {a.exclusiveFor && (
                    <span className="vvitu-annx-ribbon">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M22 10 12 5 2 10l10 5 10-5Z" /><path d="M6 12v5c0 1 2.5 2.5 6 2.5s6-1.5 6-2.5v-5" />
                        </svg>
                        Exclusive for <strong>{a.exclusiveFor}</strong>
                    </span>
                )}
            </article>
        </div>
    );
}

const AnnouncementModal = ({ isOpen, onClose, onJoinCommunity, announcements = [], announcement = null }) => {
    // Older callers passed a single `announcement`.
    const list = announcements.length ? announcements : announcement ? [announcement] : [];
    const n = list.length;
    const multi = n > 1;
    const reduce = useReducedMotion();
    const [turn, setTurn] = useState(0);
    const [paused, setPaused] = useState(false);
    const [hidden, setHidden] = useState(false);
    const breathe = useAnimationControls();
    const swipe = useRef(null);
    const first = useRef(true);

    const front = n ? ((turn % n) + n) % n : 0;
    const angle = n ? 360 / n : 0;
    // How far each face stands out from the centre, in face widths. Two faces
    // are a flat card (front and back); three or more make a prism.
    const depth = n <= 2 ? 0.001 : 0.5 / Math.tan(Math.PI / n);

    const step = useCallback((d) => setTurn((t) => t + d), []);

    // Esc closes, ← → turn, and the page behind does not scroll.
    useEffect(() => {
        if (!isOpen) return undefined;
        setTurn(0);
        first.current = true;
        const onKey = (e) => {
            if (e.key === 'Escape') onClose();
            else if (multi && e.key === 'ArrowRight') step(1);
            else if (multi && e.key === 'ArrowLeft') step(-1);
        };
        const onVis = () => setHidden(document.visibilityState === 'hidden');
        document.addEventListener('keydown', onKey);
        document.addEventListener('visibilitychange', onVis);
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('visibilitychange', onVis);
            document.body.style.overflow = prevOverflow;
        };
    }, [isOpen, onClose, multi, step]);

    // Round and round: the next face every 3 seconds, counted from the last turn
    // (so pressing an arrow restarts the wait). Held while the pointer rests on
    // the card to read it, while the tab is in the background, and never under
    // reduced motion.
    const running = isOpen && multi && !paused && !hidden && !reduce;
    useEffect(() => {
        if (!running) return undefined;
        const t = window.setTimeout(() => step(1), TURN_MS);
        return () => window.clearTimeout(t);
    }, [running, turn, step]);

    // The "breath" on every turn: the whole card dips back and comes forward.
    useEffect(() => {
        if (first.current) { first.current = false; return; }
        if (reduce || !multi) return;
        breathe.start({ scale: [1, 0.9, 1], transition: { duration: 0.95, times: [0, 0.45, 1], ease: [0.45, 0, 0.25, 1] } });
    }, [turn]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!n) return null;

    const goTo = (i) => {
        let d = i - front;
        if (d > n / 2) d -= n;
        if (d < -n / 2) d += n;
        if (d) step(d);
    };

    const onPointerDown = (e) => { swipe.current = { x: e.clientX, y: e.clientY }; };
    const onPointerUp = (e) => {
        const s = swipe.current;
        swipe.current = null;
        if (!s || !multi) return;
        const dx = e.clientX - s.x;
        if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(e.clientY - s.y)) step(dx < 0 ? 1 : -1);
    };

    const shape = n === 1 ? 'is-single' : n === 2 ? 'is-flip' : 'is-prism';
    const label = multi ? `Announcement ${front + 1} of ${n}` : 'Announcement';

    return (
        <AnimatePresence>
            {isOpen && (
                <motion.div
                    className={`vvitu-annx ${shape}${reduce ? ' is-still' : ''}`}
                    role="dialog"
                    aria-modal="true"
                    aria-roledescription={multi ? 'carousel' : undefined}
                    aria-label={label}
                    style={{
                        '--annx-faces': n,
                        // One poster: the card takes its exact shape (phone poster on phones).
                        ...(n === 1 && list[0].ratio ? { '--annx-r': list[0].ratio, '--annx-r-m': list[0].mobileImage ? (list[0].mobileRatio || list[0].ratio) : list[0].ratio } : {}),
                    }}
                    onClick={onClose}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.22 } }}
                    transition={{ duration: 0.3, ease: 'easeOut' }}
                >
                    <span className="vvitu-annx-spot" aria-hidden="true" />

                    <button type="button" className="vvitu-annx-close" onClick={onClose} aria-label="Close announcements">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                    </button>

                    <motion.div
                        className="vvitu-annx-inner"
                        onClick={(e) => e.stopPropagation()}
                        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 40, scale: 0.86, rotateX: 14 }}
                        animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
                        // Its own quick timing: the entrance spring must not slow the close.
                        exit={reduce ? { opacity: 0, transition: { duration: 0.15 } } : { opacity: 0, y: 24, scale: 0.94, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }}
                        transition={reduce ? { duration: 0.2 } : { type: 'spring', stiffness: 170, damping: 20, mass: 0.9 }}
                    >
                        {/* The badge: what this is, and which one of how many. */}
                        <div className="vvitu-annx-badge" aria-live="polite">
                            <span className="vvitu-annx-badge-icon"><Megaphone /><i aria-hidden="true" /><i aria-hidden="true" /></span>
                            <span className="vvitu-annx-badge-text">{multi ? 'Announcements' : 'Announcement'}</span>
                            {multi && <span className="vvitu-annx-badge-count">{front + 1}<small>/{n}</small></span>}
                        </div>

                        <div
                            className="vvitu-annx-stage"
                            onPointerDown={onPointerDown}
                            onPointerUp={onPointerUp}
                        >
                            {/* Only a mouse resting on the CARD holds it — not on the arrows
                                (they are siblings, so moving onto one releases it), and not
                                a tap on a phone, which fires "enter" with no "leave". */}
                            <motion.div
                                className="vvitu-annx-breath"
                                animate={breathe}
                                onPointerEnter={(e) => { if (e.pointerType === 'mouse') setPaused(true); }}
                                onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPaused(false); }}
                            >
                                <div
                                    className="vvitu-annx-prism"
                                    style={reduce ? undefined : { transform: `translateZ(calc(var(--annx-face-w) * ${-depth})) rotateY(${-turn * angle}deg)` }}
                                >
                                    {list.map((a, i) => (
                                        <div
                                            key={a.id || i}
                                            className={`vvitu-annx-face${i === front ? ' is-front' : ''}`}
                                            style={reduce ? undefined : { transform: `rotateY(${i * angle}deg) translateZ(calc(var(--annx-face-w) * ${depth}))` }}
                                        >
                                            <Face a={a} front={i === front} />
                                        </div>
                                    ))}
                                </div>
                            </motion.div>

                            {multi && (
                                <>
                                    <button type="button" className="vvitu-annx-nav is-prev" onClick={() => step(-1)} aria-label="Previous announcement"><Arrow dir="left" /></button>
                                    <button type="button" className="vvitu-annx-nav is-next" onClick={() => step(1)} aria-label="Next announcement"><Arrow dir="right" /></button>
                                </>
                            )}
                        </div>

                        {/* The front one's title and note — UNDER the card, never on the
                            poster, which carries its own text (a strip along the bottom of
                            a poster would otherwise be covered). */}
                        <div className="vvitu-annx-caption-slot" aria-live="polite">
                            <AnimatePresence mode="wait" initial={false}>
                                {(list[front].title || list[front].note) && (
                                    <motion.div
                                        key={list[front].id || front}
                                        className="vvitu-annx-caption"
                                        initial={{ opacity: 0, y: 8 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        exit={{ opacity: 0, y: -6 }}
                                        transition={{ duration: 0.3 }}
                                    >
                                        {list[front].title && <strong>{list[front].title}</strong>}
                                        {list[front].note && <span>{list[front].note}</span>}
                                    </motion.div>
                                )}
                            </AnimatePresence>
                        </div>

                        {/* One dot per announcement; the live one fills over the 3 seconds. */}
                        {multi && (
                            <div className="vvitu-annx-dots" role="tablist" aria-label="Choose an announcement">
                                {list.map((a, i) => (
                                    <button
                                        key={a.id || i}
                                        type="button"
                                        role="tab"
                                        aria-selected={i === front}
                                        aria-label={`Announcement ${i + 1}${a.title ? `: ${a.title}` : ''}`}
                                        className={`vvitu-annx-dot${i === front ? ' is-active' : ''}`}
                                        onClick={() => goTo(i)}
                                    >
                                        {i === front && running && <span key={turn} className="vvitu-annx-dot-fill" style={{ animationDuration: `${TURN_MS}ms` }} />}
                                    </button>
                                ))}
                            </div>
                        )}

                        <div className="vvitu-annx-actions">
                            <button type="button" className="vvitu-annx-btn-primary" onClick={() => (onJoinCommunity ? onJoinCommunity() : onClose())}>
                                <WhatsApp /><span>Join Community for Updates</span>
                            </button>
                            <button type="button" className="vvitu-annx-btn-ghost" onClick={onClose}>Got it</button>
                        </div>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );
};

export default AnnouncementModal;
