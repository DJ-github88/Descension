import React, { useState, useRef, useEffect, useMemo } from 'react';
import ReactDOM from 'react-dom';
import useChatStore from '../../../../store/chatStore';
import useGameStore from '../../../../store/gameStore';
import useCharacterStore from '../../../../store/characterStore';
import '../styles/MinstrelResourceBar.css';
import { useResourceBarTooltip } from '../../../../components/hud/useResourceBarTooltip';
import ClassTip from '../../../../components/hud/ClassTip';
import SpellTooltip from '../../../../components/spellcrafting-wizard/components/common/SpellTooltip';
import { cadenceToSpell } from '../cadenceToSpell';
import { ALL_CLASS_SPELLS } from '../../../classSpellGenerator';
import { MINSTREL_MAX_PER_PITCH, normalizeNoteBank, getBankSpellResourcePlan } from '../../../classResourceBanks';
import { INK, MUTED, PAGE, PAPER, RULE, ETCH, BRASS, GOOD, inked, washed } from '../../../../components/hud/calmBarPalette';
import { routeSpellCast, isP9Routed } from '../../../../services/spellConsequenceService';
import { getSpellDisplayName } from '../../../../utils/spellDisplayNames';

/**
 * MinstrelResourceBar, the "Musical Notes & Cadences" resource system.
 *
 * Spiritual sibling to ArcanoneerResourceBar. Renders a 7-segment note staff
 * (I–VII) where each segment is one of the seven musical notes, with discrete
 * pip stacks for the count banked (0–5 per note). Includes:
 *
 *   - Hover tooltip per note: shows count, function, thematic role, flavor,
 *     and a live list of which cadences the note currently participates in
 *     (✓ ready / ✗ missing partner notes).
 *   - Click-to-edit portal menu per note: pip adjuster, +1/−1, reset.
 *   - Cadence chips: one per progression (all 10). Hover shows a full
 *     UnifiedSpellCard tooltip (via SpellTooltip + cadenceToSpell adapter)
 *     so players can read the cadence's effect, range, consumed notes, etc.
 *     without leaving the bar, same UX as Arcanoneer formulation chips.
 *   - Click a ready cadence to consume its notes and log the resolution.
 *     Does NOT auto-cast the learned spell, that's still done via the
 *     action bar with its own targeting. This just tracks note economy.
 *   - Compact mode for party-HUD: single thin row of note cells + popover.
 *
 * Single source of truth for note metadata: `classResources.js`
 * `CLASS_RESOURCE_TYPES['Minstrel'].visual.notes`. Cadence matrix:
 * `minstrelData.js` `MINSTREL_DATA.cadenceMatrix` (passed via config to
 * keep this component pure and avoid a circular import).
 *
 * Specializations are intentionally NOT rendered here (currently on hold).
 *
 * Props follow the standard external resource-bar contract:
 *   { classResource, size, config, context, isOwner, onClassResourceUpdate }
 */
// One plain line of what a cadence does, built from its spell mechanics.
const summarizeCadenceSpell = (spell) => {
    if (!spell) return '';
    const parts = [];
    const dmg = spell.damageConfig;
    if (dmg?.formula) parts.push(`${dmg.formula}${dmg.damageTypes?.length ? ` ${dmg.damageTypes.join('/')}` : ''} damage`);
    if (spell.healingConfig?.formula) parts.push(`heals ${spell.healingConfig.formula}`);
    const buff = spell.buffConfig?.effects?.[0]?.name;
    if (buff) parts.push(buff);
    const debuff = spell.debuffConfig?.effects?.[0]?.name;
    if (debuff) parts.push(debuff);
    if (!parts.length) return '';
    const t = spell.targetingConfig || {};
    const reach = t.rangeDistance ? `${t.rangeDistance} ft` : t.targetingType === 'area' ? 'area' : t.targetingType === 'self' ? 'self' : '';
    const line = parts.join(', ');
    return `${line.charAt(0).toUpperCase()}${line.slice(1)}${reach ? ` · ${reach}` : ''}`;
};

const MinstrelResourceBar = ({
    classResource = {},
    size = 'normal',
    config = {},
    context = 'hud',
    isOwner = true,
    onClassResourceUpdate = null,
    showcase = false,
}) => {
    // ===== Configuration =====
    // Seven scale degrees keep their spectrum, toned toward ink for parchment.
    const notes = (config?.visual?.notes || []).map((n) => ({ ...n, color: inked(n.color || '#68533e', 0.38), glow: inked(n.glow || n.color || '#68533e', 0.22) }));
    const maxPerNote = MINSTREL_MAX_PER_PITCH;
    // Cadence matrix is plumbed via config.cadenceMatrix by ClassResourceBar's
    // dispatcher, we don't import minstrelData directly (avoids circular deps
    // and matches the Arcanoneer pattern).
    const matrix = config?.cadenceMatrix || null;
    const matrixEntries = useMemo(() => matrix?.entries || [], [matrix]);

    // Cadences are spells a Minstrel learns level by level. The owner's own bar
    // lists only the resolver spells they actually know, with the exact notes
    // each one needs. Previews (rules page, someone else's bar, no Minstrel
    // loaded) show the full songbook as reference instead.
    const characterClass = useCharacterStore(state => state.class);
    const knownSpellIds = useCharacterStore(state => state.class_spells?.known_spells);
    const learnedMode = !showcase && isOwner && characterClass === 'Minstrel';
    const cadenceEntries = useMemo(() => {
        if (!learnedMode) return matrixEntries;
        const known = new Set(Array.isArray(knownSpellIds) ? knownSpellIds : []);
        return (ALL_CLASS_SPELLS.Minstrel || [])
            .filter(spell => known.has(spell.id))
            .map(spell => ({ spell, combo: spell.musicalCombo || spell.specialMechanics?.musicalCombo }))
            .filter(({ combo }) => combo?.type === 'resolver' && Array.isArray(combo.requires) && combo.requires.length)
            .map(({ spell, combo }) => {
                const reference = matrixEntries.find(entry => entry.name === spell.name) || {};
                return {
                    ...reference,
                    id: spell.id,
                    name: spell.name,
                    level: spell.level,
                    notes: Object.fromEntries(combo.requires.map(({ note, count }) => [note, count])),
                    sequence: reference.sequence || combo.requires.map(({ note, count }) => (count > 1 ? `${note}×${count}` : note)).join(' · '),
                    _spell: spell
                };
            })
            .sort((a, b) => (a.level || 0) - (b.level || 0) || a.name.localeCompare(b.name));
    }, [learnedMode, knownSpellIds, matrixEntries]);

    // Builder songs the character knows, with the exact notes each one banks.
    const knownSongs = useMemo(() => {
        if (!learnedMode) return [];
        const known = new Set(Array.isArray(knownSpellIds) ? knownSpellIds : []);
        return (ALL_CLASS_SPELLS.Minstrel || [])
            .filter(spell => known.has(spell.id))
            .map(spell => ({ spell, combo: spell.musicalCombo || spell.specialMechanics?.musicalCombo }))
            .filter(({ combo }) => combo?.type === 'builder' && Array.isArray(combo.generates) && combo.generates.length)
            .map(({ spell, combo }) => ({ id: spell.id, name: spell.name, level: spell.level || 1, generates: combo.generates, _spell: spell }))
            .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    }, [learnedMode, knownSpellIds]);

    const canEdit = isOwner;
    const isCompact = size === 'small' || context === 'party';

    // ===== State =====
    // `notes` state mirrors the canonical 7-element count array
    // (index 0 = I, 6 = VII; values are banked counts 0–5). Default to all
    // zeros if upstream hasn't populated it yet so the bar never NaNs.
    const normalizeNotes = normalizeNoteBank;
    const [localNotes, setLocalNotes] = useState(normalizeNotes(classResource?.notes));
    const [hoveredNoteIndex, setHoveredNoteIndex] = useState(null);
    const [editMenuNoteIndex, setEditMenuNoteIndex] = useState(null);
    const [showPanel, setShowPanel] = useState(false);
    // Cadences are collapsed by default behind an extend toggle so the bar remains compact in the header.
    const [showCadences, setShowCadences] = useState(false);
    // Cadence spellcard hover, shows a full-screen foggy spellcard (same UX
    // as hovering spells in the action bar / Arcanoneer formulations) via
    // SpellTooltip's fullscreenMode.
    const [hoveredCadence, setHoveredCadence] = useState(null);
    const [showStaffTooltip, setShowStaffTooltip] = useState(false);
    const cadHoverTimeoutRef = useRef(null);
    const cadHideTimeoutRef = useRef(null);

    // Keep localNotes in sync if upstream classResource changes (e.g. multiplayer).
    useEffect(() => {
        const incoming = normalizeNotes(classResource?.notes);
        if (incoming.some((v, i) => v !== localNotes[i])) {
            setLocalNotes(incoming);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [classResource?.notes]);

    const barRef = useRef(null);
    const editMenuRef = useRef(null);
    const panelRef = useRef(null);

    // Close panel and edit menus when clicking outside
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (showPanel) {
                const inPanel = panelRef.current && panelRef.current.contains(e.target);
                const inBar = barRef.current && barRef.current.contains(e.target);
                if (!inPanel && !inBar) {
                    setShowPanel(false);
                }
            }
            if (editMenuNoteIndex !== null) {
                const inMenu = editMenuRef.current && editMenuRef.current.contains(e.target);
                const inBar = barRef.current && barRef.current.contains(e.target);
                if (!inMenu && !inBar) {
                    setEditMenuNoteIndex(null);
                }
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [showPanel, editMenuNoteIndex]);

    // Shared tooltip hook positions the tooltip portal centered above/below the bar.
    const tooltipRef = useResourceBarTooltip(
        barRef,
        (hoveredNoteIndex !== null || showStaffTooltip) && !showPanel && editMenuNoteIndex === null,
        [hoveredNoteIndex, showStaffTooltip, showPanel, editMenuNoteIndex, localNotes],
        {
            preferredWidth: 320,
            preferredHeight: 260,
        }
    );

    // ===== Stores / logging =====
    const { addCombatNotification } = useChatStore();
    const isGMMode = useGameStore(state => state.isGMMode);
    const currentPlayerName = useCharacterStore(state => state.name || 'Player');

    const getActorName = () => {
        const actorName = currentPlayerName || 'Player';
        return isGMMode ? `${actorName} (GM)` : actorName;
    };

    const logChange = (noteName, amount, isPositive) => {
        const absAmount = Math.abs(amount);
        if (absAmount === 0) return;
        const actorName = getActorName();
        const characterName = currentPlayerName || 'Character';
        const verb = isPositive ? 'generated' : 'spent';
        addCombatNotification({
            type: 'combat_resource',
            attacker: actorName,
            target: characterName,
            amount: absAmount,
            resourceType: 'classResource',
            isPositive,
            customMessage: `${characterName} ${verb} ${absAmount} ${noteName} note${absAmount === 1 ? '' : 's'}`,
        });
    };

    // ===== Derived values =====
    // Map numeral → current banked count for quick cadence readiness lookups.
    const noteCountByNumeral = useMemo(() => {
        const map = {};
        notes.forEach((n, i) => { map[n.numeral] = localNotes[i] || 0; });
        return map;
    }, [localNotes, notes]);

    const totalBanked = localNotes.reduce((a, b) => a + b, 0);

    // Which cadences are currently resolvable (all required notes banked)?
    const readyCadences = useMemo(() => {
        const out = [];
        for (const entry of cadenceEntries) {
            let ready = true;
            for (const [numeral, need] of Object.entries(entry.notes || {})) {
                if ((noteCountByNumeral[numeral] || 0) < need) { ready = false; break; }
            }
            if (ready) out.push(entry);
        }
        return out;
    }, [cadenceEntries, noteCountByNumeral]);

    const readyCount = readyCadences.length;

    // ===== Actions =====
    const commitNotes = (next, changeLog = null) => {
        const clamped = normalizeNoteBank(next);
        setLocalNotes(clamped);
        if (onClassResourceUpdate) onClassResourceUpdate('notes', clamped);
        if (changeLog) logChange(changeLog.name, changeLog.amount, changeLog.isPositive);
    };

    const adjustNote = (noteIndex, delta) => {
        if (!canEdit) return;
        const next = [...localNotes];
        const oldValue = next[noteIndex];
        next[noteIndex] = Math.max(0, Math.min(maxPerNote, oldValue + delta));
        const actualAmount = Math.abs(next[noteIndex] - oldValue);
        setLocalNotes(next);
        if (actualAmount > 0) {
            const noteName = notes[noteIndex]?.name || 'Musical Note';
            logChange(noteName, actualAmount, delta > 0);
            if (onClassResourceUpdate) onClassResourceUpdate('notes', next);
        }
    };

    const setNoteCount = (noteIndex, newCount) => {
        if (!canEdit) return;
        const oldValue = localNotes[noteIndex];
        const clamped = Math.max(0, Math.min(maxPerNote, newCount));
        if (clamped === oldValue) return;
        const next = [...localNotes];
        next[noteIndex] = clamped;
        const delta = clamped - oldValue;
        commitNotes(next, { name: notes[noteIndex]?.name || 'Musical Note', amount: Math.abs(delta), isPositive: delta > 0 });
    };

    const resetNote = (noteIndex) => {
        if (!canEdit) return;
        setNoteCount(noteIndex, 0);
    };

    const clearAll = () => {
        if (!canEdit || totalBanked === 0) return;
        const cleared = totalBanked;
        commitNotes([0, 0, 0, 0, 0, 0, 0], { name: 'all notes', amount: cleared, isPositive: false });
    };

    /**
     * Resolve a cadence: consumes the required notes and logs it.
     * Doesn't directly fire the learned spell, that's the action bar's job
     * (cadences exist as learnable spells like `minstrel_perfect_cadence`).
     * This just decrements the bank so the player sees their notes spent.
     */
    const resolveCadence = (entry) => {
        if (!canEdit) return;
        if (!showcase && entry?._spell && routeSpellCast(entry._spell, { producer: 'minstrel' })) {
            setShowPanel(false);
            return;
        }
        const plan = getBankSpellResourcePlan({ _cadenceNotes: entry.notes }, { type: 'musicalNotes', notes: localNotes }, 'Minstrel');
        if (!plan.affordable) return;
        commitNotes(plan.nextResource.notes, { name: `${getSpellDisplayName(entry)} cadence`, amount: plan.costs.length, isPositive: false });
    };

    // ===== Outside-click handling =====
    useEffect(() => {
        if (editMenuNoteIndex === null) return;
        const onDown = (e) => {
            const inMenu = editMenuRef.current?.contains(e.target);
            const inBar = barRef.current?.contains(e.target);
            if (!inMenu && !inBar) setEditMenuNoteIndex(null);
        };
        const id = setTimeout(() => document.addEventListener('mousedown', onDown), 0);
        return () => { clearTimeout(id); document.removeEventListener('mousedown', onDown); };
    }, [editMenuNoteIndex]);

    useEffect(() => {
        if (!showPanel) return;
        const onDown = (e) => {
            const inPanel = panelRef.current?.contains(e.target);
            const inBar = barRef.current?.contains(e.target);
            if (!inPanel && !inBar) setShowPanel(false);
        };
        const id = setTimeout(() => document.addEventListener('mousedown', onDown), 0);
        return () => { clearTimeout(id); document.removeEventListener('mousedown', onDown); };
    }, [showPanel]);

    // ===== Lookup helpers =====
    const cadencesUsingNote = (numeral) => cadenceEntries.filter(e => Object.keys(e.notes || {}).includes(numeral));
    const isCadenceReady = (entry) => {
        for (const [numeral, need] of Object.entries(entry.notes || {})) {
            if ((noteCountByNumeral[numeral] || 0) < need) return false;
        }
        return true;
    };

    // ========================================================================
    // RENDER SUB-FRAGMENTS
    // ========================================================================

    // Tooltip content for the currently-hovered note, using the shared
    // ClassTip body (Mechanic / Right now / Use) inside the standard
    // tooltip shell so every class reads the same way.
    const renderHoverTooltip = () => {
        if (showPanel || editMenuNoteIndex !== null) return null;
        if (hoveredNoteIndex === null && !showStaffTooltip) return null;

        if (hoveredNoteIndex !== null) {
            const note = notes[hoveredNoteIndex];
            if (!note) return null;
            const count = localNotes[hoveredNoteIndex] || 0;
            const forms = cadencesUsingNote(note.numeral);
            const readyForms = forms.filter(isCadenceReady);
            return ReactDOM.createPortal(
                <div ref={tooltipRef} className="unified-resourcebar-tooltip pathfinder-tooltip minstrel-tooltip" style={{ position: 'fixed', left: 0, top: 0, opacity: 0, pointerEvents: 'none', zIndex: 100000 }}>
                    <ClassTip
                        icon="fas fa-music"
                        tint={note.color}
                        title={`${note.name} (${note.numeral})`}
                        subtitle="Minstrel Musical Note"
                        state={`${count}/${maxPerNote}`}
                        stateTone={count > 0 ? 'good' : 'neutral'}
                        mechanic={`${note.function} — ${note.description} Generated by ${note.generatedBy}; spent when a cadence resolves. Stacks to ${maxPerNote}.`}
                        status={[
                            count > 0
                                ? `${count} banked — spendable in cadences.`
                                : 'Empty — play builder spells to bank this note.',
                            readyForms.length > 0
                                ? `Ready: ${readyForms.map(f => f.name).join(', ')}.`
                                : forms.length > 0
                                    ? `No cadence ready — needs partner notes (${forms.length} cadences use this note).`
                                    : null,
                        ]}
                        usage={canEdit ? 'Click note to open its tuner (party view: click cycles) · Right-click -1 · CADENCE opens the songbook.' : null}
                    />
                </div>,
                document.body
            );
        }

        // General Minstrel Staff Overview
        const readyCadences = cadenceEntries.filter(isCadenceReady);
        return ReactDOM.createPortal(
            <div ref={tooltipRef} className="unified-resourcebar-tooltip pathfinder-tooltip minstrel-tooltip" style={{ position: 'fixed', left: 0, top: 0, opacity: 0, pointerEvents: 'none', zIndex: 100000 }}>
                <ClassTip
                    icon="fas fa-music"
                    tint="#ec4899"
                    title="Minstrel Musical Stave"
                    subtitle="Cadence Engine & Harmonic Weave"
                    state={`${totalBanked} Notes Banked`}
                    stateTone={readyCadences.length > 0 ? 'good' : 'neutral'}
                    mechanic="Bank notes by casting builder spells (max 5 per pitch, I-VII); resolve cadences to spend them. Notes decay 1 per minute out of combat."
                    status={[
                        `Held: ${totalBanked}/35 notes.`,
                        readyCadences.length > 0
                            ? `Ready cadences: ${readyCadences.map(c => c.name).join(', ')}.`
                            : 'No complete cadence — bank the missing pitches.',
                        'Open CADENCE for the full songbook.'
                    ]}
                    usage="Click a note to tune it · Right-click -1 · CADENCE / Show Available Cadences opens the songbook"
                    hint="Minstrels string individual melodic notes into harmonious cadences that inspire allies or unbalance foes."
                />
            </div>,
            document.body
        );
    };

    // Single note segment, used by the full-mode staff. Height is inline so
    // it can't be overridden by external CSS (matches Arcanoneer workaround).
    const segmentHeight = showcase ? 95 : (size === 'large' ? 86 : (size === 'small' ? 48 : 64));
    const renderNoteSegment = (note, index) => {
        const count = localNotes[index] || 0;
        const isHovered = hoveredNoteIndex === index;
        return (
            <div
                key={index}
                className={`minstrel-note-segment ${count > 0 ? 'filled' : 'empty'} ${isHovered ? 'hovered' : ''}`}
                onClick={(e) => {
                    e.stopPropagation();
                    if (!canEdit) return;
                    if (editMenuNoteIndex === index) setEditMenuNoteIndex(null);
                    else setEditMenuNoteIndex(index);
                }}
                onContextMenu={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    e.stopPropagation();
                    adjustNote(index, -1);
                }}
                onMouseEnter={() => setHoveredNoteIndex(index)}
                onMouseLeave={() => setHoveredNoteIndex(null)}
                style={{
                    height: `${segmentHeight}px`,
                    cursor: canEdit ? 'pointer' : 'default',
                    '--note-color': note.color,
                    '--note-glow': note.glow,
                    '--fill-percent': showcase ? `${Math.min((count / maxPerNote) * 100, 100)}%` : '0%',
                }}
            >
                {showcase && count > 0 && <div className="minstrel-note-fill-overlay" />}
                <div className="minstrel-note-pips">
                    {Array.from({ length: maxPerNote }).map((_, p) => (
                        <span key={p} className={`minstrel-note-pip ${p < count ? 'on' : 'off'}`} />
                    ))}
                </div>
                <div className="minstrel-note-label">
                    <span className="minstrel-note-numeral">{note.numeral}</span>
                    <span className="minstrel-note-name">{note.name}</span>
                </div>
                <div className="minstrel-note-count-badge">{count}</div>
            </div>
        );
    };

    // The staff grid (7 segments), full mode. In showcase mode (rules page)
    // the grid switches to 4 columns so it fits a constrained container.
    const renderNoteGrid = () => {
        const cols = showcase ? 4 : 7;
        return (
            <div className="minstrel-note-grid" ref={barRef} style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
                {notes.map((note, index) => renderNoteSegment(note, index))}
            </div>
        );
    };

    // Header showing totals + ready count.
    const renderHeader = ({ compact = false } = {}) => (
        <div className="minstrel-header">
            <span className="minstrel-title-label"><i className="fas fa-music" /> Notes</span>
            <div className="minstrel-totals">
                <span className="minstrel-total-count" title="Total notes banked">{totalBanked}/{maxPerNote * 7}</span>
                <span
                    className={`minstrel-ready-badge ${readyCount > 0 ? 'has-ready' : ''}`}
                    title={readyCount > 0 ? `${readyCount} cadence${readyCount === 1 ? '' : 's'} ready (click to toggle)` : 'Click to toggle cadences'}
                    onClick={(e) => { e.stopPropagation(); setShowCadences(!showCadences); }}
                    style={{ cursor: 'pointer' }}
                >
                    <i className="fas fa-music" /> {readyCount}
                </span>
            </div>
        </div>
    );

    // Cadence chips, one per progression (all 10). Hover shows a full
    // spellcard tooltip (via SpellTooltip + cadenceToSpell adapter) so
    // players can read the cadence's effect, range, consumed notes, etc.
    // without leaving the bar. Uses fullscreenMode, same foggy-backdrop
    // presentation as action-bar spell hovers and Arcanoneer formulations.
    const handleCadHoverEnter = (entry) => {
        if (cadHideTimeoutRef.current) { clearTimeout(cadHideTimeoutRef.current); cadHideTimeoutRef.current = null; }
        if (cadHoverTimeoutRef.current) clearTimeout(cadHoverTimeoutRef.current);
        cadHoverTimeoutRef.current = setTimeout(() => {
            setHoveredCadence(entry);
        }, 300);
    };
    const handleCadHoverLeave = () => {
        if (cadHoverTimeoutRef.current) clearTimeout(cadHoverTimeoutRef.current);
        cadHideTimeoutRef.current = setTimeout(() => setHoveredCadence(null), 100);
    };
    const handleCadTooltipEnter = () => {
        if (cadHideTimeoutRef.current) { clearTimeout(cadHideTimeoutRef.current); cadHideTimeoutRef.current = null; }
    };
    const handleCadTooltipLeave = () => {
        cadHideTimeoutRef.current = setTimeout(() => setHoveredCadence(null), 100);
    };

    const renderCadenceTooltip = () => {
        if (!hoveredCadence) return null;
        const spell = hoveredCadence._spell || cadenceToSpell(hoveredCadence, matrix);
        if (!spell) return null;
        return (
            <SpellTooltip
                spell={spell}
                fullscreenMode
                onMouseEnter={handleCadTooltipEnter}
                onMouseLeave={handleCadTooltipLeave}
            />
        );
    };

    const renderCadenceChips = () => {
        if (cadenceEntries.length === 0) return null;
        // Always show all cadences, 10 is a manageable count and players want
        // to read every cadence's spellcard whether or not it's currently
        // resolvable. The ready/locked styling indicates which are spendable
        // given the current note bank. (Arcanoneer filters to ready-only in
        // showcase because it has 36 formulations; Minstrel's 10 don't need it.)
        const visibleEntries = cadenceEntries;
        return (
            <div className="minstrel-cadence-chips">
                {visibleEntries.map(entry => {
                    const ready = isCadenceReady(entry);
                    const costStr = Object.entries(entry.notes)
                        .map(([numeral, cnt]) => `${numeral}${cnt > 1 ? `×${cnt}` : ''}`)
                        .join(' · ');
                    return (
                        <div
                            key={entry.id}
                            className="minstrel-cad-chip-wrapper"
                            onMouseEnter={() => handleCadHoverEnter(entry)}
                            onMouseLeave={handleCadHoverLeave}
                        >
                            <button
                                className={`minstrel-cad-chip ${ready ? 'ready' : ''}`}
                                disabled={!ready || !canEdit}
                                onClick={(e) => { e.stopPropagation(); resolveCadence(entry); }}
                                title={`${getSpellDisplayName(entry)}\n${entry.sequence}\nCost: ${costStr}\n${ready ? '✓ Ready, click to resolve' : '✗ Not enough notes'}`}
                            >
                                <span className="minstrel-cad-chip-name">{getSpellDisplayName(entry)}</span>
                                <span className="minstrel-cad-chip-seq">{entry.sequence}</span>
                                <span className="minstrel-cad-chip-cost">{costStr}</span>
                            </button>
                        </div>
                    );
                })}
                {renderCadenceTooltip()}
            </div>
        );
    };

    // Per-note edit menu (portal), mirrors Arcanoneer's per-block edit menu.
    const renderEditMenu = () => {
        if (editMenuNoteIndex === null || !barRef.current) return null;
        const note = notes[editMenuNoteIndex];
        if (!note) return null;
        const count = localNotes[editMenuNoteIndex] || 0;
        const barRect = barRef.current.getBoundingClientRect();
        const menuWidth = 270;
        let left = barRect.left + (barRect.width / 2) - (menuWidth / 2);
        if (left < 8) left = 8;
        if (left + menuWidth > window.innerWidth - 8) left = window.innerWidth - menuWidth - 8;
        const spaceBelow = window.innerHeight - barRect.bottom;
        const top = spaceBelow > 240 ? barRect.bottom + 6 : Math.max(8, barRect.top - 240);
        return ReactDOM.createPortal(
            <div
                ref={editMenuRef}
                className="unified-context-menu compact context-menu-container minstrel-menu-container note-menu class-resource-menu"
                onMouseDown={(e) => { e.stopPropagation(); if (e.nativeEvent?.stopImmediatePropagation) e.nativeEvent.stopImmediatePropagation(); }}
                onClick={(e) => { e.stopPropagation(); if (e.nativeEvent?.stopImmediatePropagation) e.nativeEvent.stopImmediatePropagation(); }}
                onMouseEnter={(e) => { e.stopPropagation(); setShowStaffTooltip(false); }}
                onMouseMove={(e) => e.stopPropagation()}
                onMouseOver={(e) => e.stopPropagation()}
                style={{ position: 'fixed', top: `${top}px`, left: `${left}px`, width: `${menuWidth}px`, zIndex: 100000 }}
            >
                <div className="cm cm-compact" style={{ '--cm-accent': note.color, '--cm-accent-deep': '#4a3420', '--cm-wash': '#f3e7cc' }}>
                    <header className="cm-head">
                        <span className="cm-seal">{note.numeral}</span>
                        <div className="cm-titles">
                            <div className="cm-eyebrow">Banked note {count}/{maxPerNote}</div>
                            <div className="cm-title">{note.name}</div>
                            <div className="cm-sub">{note.function}</div>
                        </div>
                        <button type="button" className="cm-x" aria-label="Close menu" onClick={(e) => { e.stopPropagation(); setEditMenuNoteIndex(null); }}>
                            <i className="fas fa-times" aria-hidden="true"></i>
                        </button>
                    </header>
                    <p className="cm-line">{note.description}</p>
                    <div className="cm-track" style={{ '--cm-cols': maxPerNote + 1 }} role="group" aria-label={`Set ${note.name} count`}>
                        {Array.from({ length: maxPerNote + 1 }).map((_, val) => (
                            <button
                                key={val}
                                type="button"
                                className={`cm-pip ${count === val ? 'active' : ''} ${count >= val && val > 0 ? 'lit' : ''}`}
                                onClick={(e) => { e.stopPropagation(); setNoteCount(editMenuNoteIndex, val); }}
                                disabled={!canEdit}
                                title={`Set to ${val}`}
                            >
                                {val}
                            </button>
                        ))}
                    </div>
                    <div className="cm-row" style={{ '--cm-cols': 3 }}>
                        <button type="button" className="context-menu-button spend" onClick={(e) => { e.stopPropagation(); adjustNote(editMenuNoteIndex, -1); }} disabled={!canEdit || count === 0}>
                            <i className="fas fa-minus" aria-hidden="true"></i> 1
                        </button>
                        <button type="button" className="context-menu-button gain" onClick={(e) => { e.stopPropagation(); adjustNote(editMenuNoteIndex, 1); }} disabled={!canEdit || count >= maxPerNote}>
                            <i className="fas fa-plus" aria-hidden="true"></i> 1
                        </button>
                        <button type="button" className="context-menu-button quiet" onClick={(e) => { e.stopPropagation(); resetNote(editMenuNoteIndex); }} disabled={!canEdit || count === 0} title="Reset to 0" aria-label="Reset note">
                            <i className="fas fa-undo" aria-hidden="true"></i>
                        </button>
                    </div>
                </div>
            </div>,
            document.body
        );
    };

    // ========================================================================
    // COMPACT MODE (party-HUD): Illuminated Scale Stave SVG Prototype
    // ========================================================================
    // ========================================================================
    // COMPACT MODE (party-HUD): Illuminated Grand Stave & Cadence Folio
    // ========================================================================
    const renderCompactRow = () => {
        // Grand 76px fantasy soundboard folio:
        // Ornate gilded rosewood soundboard, left lyre/treble clef,
        // 5 golden staff lines with 7 ascending jewel note stations,
        // discrete illuminated pip beads per note, harmonic ligature chord arcs,
        // and right cadence resonator bell.
        const pitchYs = [55, 48, 41, 34, 27, 20, 13];
        const pitchXs = [32, 62, 92, 122, 152, 182, 212];

        // Find active ready cadence connections for ligature curves
        const firstReadyCadence = cadenceEntries.find(entry => isCadenceReady(entry));
        let readyNoteIndices = [];
        if (firstReadyCadence) {
            readyNoteIndices = Object.keys(firstReadyCadence.notes)
                .map(numeral => notes.findIndex(n => n.numeral === numeral))
                .filter(idx => idx !== -1)
                .sort((a, b) => a - b);
        }

        return (
            <div className={`class-resource-bar musical-notes-combo ${size} party-context`}>
                <div
                    className="minstrel-compact-row minstrel-stave-row"
                    ref={barRef}
                    onMouseEnter={() => setShowStaffTooltip(true)}
                    onMouseLeave={() => setShowStaffTooltip(false)}
                >
                    <svg
                        className="minstrel-stave-svg"
                        viewBox="0 0 292 76"
                        preserveAspectRatio="xMidYMid meet"
                        xmlns="http://www.w3.org/2000/svg"
                    >
                        <defs>
                            <linearGradient id="minstrelStaffWood" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={PAGE} />
                                <stop offset="100%" stopColor={PAGE} />
                            </linearGradient>
                            <linearGradient id="minstrelGoldBorder" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stopColor={RULE} />
                                <stop offset="100%" stopColor={RULE} />
                            </linearGradient>
                        </defs>

                        {/* Chassis Base Plate with Soft Outer Glow & Bevel */}
                        <rect
                            x="1.5"
                            y="1.5"
                            width="289"
                            height="73"
                            rx="3"
                            fill="url(#minstrelStaffWood)"
                            stroke="url(#minstrelGoldBorder)"
                            strokeWidth="1.2"
                            className="minstrel-chassis-base"
                        />

                        {/* Inner Etched Bevel Inset */}
                        <rect
                            x="3.5"
                            y="3.5"
                            width="285"
                            height="69"
                            rx="1.5"
                            fill="none"
                            stroke={RULE}
                            opacity="0.5"
                            strokeWidth="0.75"
                            pointerEvents="none"
                        />

                        {/* Filigree Corner Flourishes */}
                        <path d="M 5 14 L 14 5 M 5 62 L 14 71 M 287 14 L 278 5 M 287 62 L 278 71" stroke={RULE} strokeWidth="0.7" opacity="0.6" fill="none" pointerEvents="none" />

                        {/* =================================================== */}
                        {/* 5 GOLDEN MUSICAL STAFF LINES (EXPANDED TO FULL STAVE)*/}
                        {/* =================================================== */}
                        {[20, 27, 34, 41, 48].map((lineY, idx) => (
                            <line
                                key={idx}
                                x1="18"
                                y1={lineY}
                                x2="228"
                                y2={lineY}
                                stroke={MUTED}
                                strokeWidth="0.6"
                                opacity="0.45"
                            />
                        ))}

                        {/* Stave Start Barlines */}
                        <line x1="18" y1="18" x2="18" y2="50" stroke={MUTED} strokeWidth="1.1" />
                        <line x1="20.5" y1="18" x2="20.5" y2="50" stroke={MUTED} strokeWidth="0.5" opacity="0.6" />

                        {/* Stave End Barlines */}
                        <line x1="225.5" y1="18" x2="225.5" y2="50" stroke={MUTED} strokeWidth="0.5" opacity="0.6" />
                        <line x1="228" y1="18" x2="228" y2="50" stroke={MUTED} strokeWidth="1.1" />

                        {/* Low-note Ledger Line (Note I sits on ledger at y = 55) */}
                        <line x1="22" y1="55" x2="42" y2="55" stroke={MUTED} strokeWidth="0.6" opacity="0.6" />
                        {/* High-note Ledger Line (Note VII sits on ledger at y = 13) */}
                        <line x1="202" y1="13" x2="222" y2="13" stroke={MUTED} strokeWidth="0.6" opacity="0.6" />

                        {/* Harmonic Ligature Curve if Cadence is ready */}
                        {readyNoteIndices.length >= 2 && (
                            <g className="minstrel-harmonic-ligatures" pointerEvents="none">
                                <path
                                    d={`M ${pitchXs[readyNoteIndices[0]]} ${pitchYs[readyNoteIndices[0]] - 7} Q ${(pitchXs[readyNoteIndices[0]] + pitchXs[readyNoteIndices[readyNoteIndices.length - 1]]) / 2} 4, ${pitchXs[readyNoteIndices[readyNoteIndices.length - 1]]} ${pitchYs[readyNoteIndices[readyNoteIndices.length - 1]] - 7}`}
                                    fill="none"
                                    stroke={BRASS}
                                    strokeWidth="1.2"
                                    strokeDasharray="4 2"
                                    opacity="0.9"
                                />
                                <path
                                    d={`M ${pitchXs[readyNoteIndices[0]]} ${pitchYs[readyNoteIndices[0]] - 7} Q ${(pitchXs[readyNoteIndices[0]] + pitchXs[readyNoteIndices[readyNoteIndices.length - 1]]) / 2} 4, ${pitchXs[readyNoteIndices[readyNoteIndices.length - 1]]} ${pitchYs[readyNoteIndices[readyNoteIndices.length - 1]] - 7}`}
                                    fill="none"
                                    stroke={BRASS}
                                    strokeWidth="0.5"
                                    opacity="0.6"
                                />
                            </g>
                        )}

                        {/* =================================================== */}
                        {/* 7 ASCENDING PITCH STATIONS (I through VII)          */}
                        {/* =================================================== */}
                        {notes.map((note, index) => {
                            const count = localNotes[index] || 0;
                            const noteX = pitchXs[index];
                            const noteY = pitchYs[index];
                            const isFilled = count > 0;
                            const isHovered = hoveredNoteIndex === index;
                            // Real notation: high notes (cy <= 30) take down-stems, low notes take up-stems
                            const stemDown = noteY <= 30;
                            const stemEnd = stemDown ? noteY + 16 : noteY - 16;
                            const stemX = stemDown ? noteX - 4.8 : noteX + 4.8;

                            return (
                                <g
                                    key={index}
                                    className={`svg-note-station station-${note.numeral} ${isFilled ? 'active' : 'dormant'} ${isHovered ? 'hovered' : ''}`}
                                    onMouseEnter={(e) => { e.stopPropagation(); setHoveredNoteIndex(index); }}
                                    onMouseLeave={(e) => { e.stopPropagation(); setHoveredNoteIndex(null); }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (!canEdit) return;
                                        const next = count >= maxPerNote ? 0 : count + 1;
                                        setNoteCount(index, next);
                                    }}
                                    onContextMenu={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (!canEdit) return;
                                        adjustNote(index, -1);
                                    }}
                                    style={{ cursor: canEdit ? 'pointer' : 'default' }}
                                >
                                    {/* Generous invisible click target (28px wide >= 26px for smoke test, full height) */}
                                    <rect
                                        x={noteX - 14}
                                        y="2"
                                        width="28"
                                        height="72"
                                        fill="transparent"
                                        pointerEvents="all"
                                    />

                                    {/* Hover Ring feedback */}
                                    {isHovered && (
                                        <circle
                                            cx={noteX}
                                            cy={noteY}
                                            r="11"
                                            fill={note.color}
                                            opacity="0.22"
                                            stroke={note.color}
                                            strokeWidth="0.8"
                                            strokeDasharray="3 2"
                                            pointerEvents="none"
                                        />
                                    )}

                                    {/* Soundwave concentric ripple when filled */}
                                    {isFilled && (
                                        <circle
                                            cx={noteX}
                                            cy={noteY}
                                            r="10.5"
                                            fill="none"
                                            stroke={note.glow}
                                            strokeWidth="0.6"
                                            strokeDasharray="3 2"
                                            opacity={isHovered ? "0.85" : "0.35"}
                                            pointerEvents="none"
                                        />
                                    )}

                                    {/* Note Head: Empty Watermark Socket vs Active Glowing Jewel */}
                                    <ellipse
                                        cx={noteX}
                                        cy={noteY}
                                        rx="5.8"
                                        ry="4"
                                        transform={`rotate(-22 ${noteX} ${noteY})`}
                                        fill={isFilled ? washed(note.color, 0.55) : PAPER}
                                        stroke={isFilled ? (isHovered ? INK : note.color) : (isHovered ? MUTED : RULE)}
                                        strokeWidth={isFilled ? "1.2" : "0.75"}
                                        pointerEvents="none"
                                    />

                                    {/* Specular Highlight Sheen on Filled Note Head */}
                                    {isFilled && (
                                        <ellipse
                                            cx={noteX - 1.6}
                                            cy={noteY - 1.2}
                                            rx="3.5"
                                            ry="1.8"
                                            transform={`rotate(-22 ${noteX} ${noteY})`}
                                            fill={PAGE} opacity="0.5"
                                            pointerEvents="none"
                                        />
                                    )}

                                    {/* Note Stem */}
                                    <line
                                        x1={stemX}
                                        y1={noteY}
                                        x2={stemX}
                                        y2={stemEnd}
                                        stroke={isFilled ? note.color : ETCH}
                                        strokeWidth={isFilled ? "1.5" : "0.8"}
                                        strokeDasharray={isFilled ? undefined : "2 2"}
                                        strokeLinecap="round"
                                        pointerEvents="none"
                                    />

                                    {/* Note Flag for single notes */}
                                    {isFilled && (
                                        <path
                                            d={stemDown
                                                ? `M ${stemX} ${stemEnd} C ${stemX + 4} ${stemEnd - 4} ${stemX + 5} ${stemEnd - 8} ${stemX + 1} ${stemEnd - 11}`
                                                : `M ${stemX} ${stemEnd} C ${stemX + 4} ${stemEnd + 4} ${stemX + 5} ${stemEnd + 8} ${stemX + 1} ${stemEnd + 11}`
                                            }
                                            fill="none"
                                            stroke={note.color}
                                            strokeWidth="1.3"
                                            strokeLinecap="round"
                                            pointerEvents="none"
                                        />
                                    )}

                                    {/* 5-Pip Banked Gauge Beads */}
                                    <g className="minstrel-station-pips" pointerEvents="none">
                                        {Array.from({ length: maxPerNote }, (_, p) => {
                                            const pipX = noteX - 8 + p * 4;
                                            const pipY = 68.5;
                                            const isPipFilled = p < count;
                                            return (
                                                <circle
                                                    key={p}
                                                    cx={pipX}
                                                    cy={pipY}
                                                    r={isPipFilled ? 1.4 : 1.1}
                                                    fill={isPipFilled ? note.color : PAPER}
                                                    stroke={isPipFilled ? (isHovered ? INK : note.color) : RULE}
                                                    strokeWidth="0.5"
                                                />
                                            );
                                        })}
                                    </g>

                                    {/* Roman Numeral & Count Badge */}
                                    <text
                                        className="svg-note-numeral"
                                        x={noteX}
                                        y="63"
                                        textAnchor="middle"
                                        fill={isFilled ? note.color : MUTED}
                                        fontSize="8.5"
                                        fontWeight={isFilled ? "800" : "600"}
                                        fontFamily="'Cinzel', serif"
                                        letterSpacing="0.2"
                                        pointerEvents="none"
                                    >
                                        {note.numeral}
                                        {isFilled && count > 1 && (
                                            <tspan fontSize="7.2" fontWeight="700" fill={INK}>{`×${count}`}</tspan>
                                        )}
                                    </text>
                                </g>
                            );
                        })}

                        {/* =================================================== */}
                        {/* RIGHT SECTION: INLAID ACOUSTIC CADENCE ROSETTE SEAL */}
                        {/* =================================================== */}
                        <g
                            className={`minstrel-cadence-seal ${readyCount > 0 ? 'has-ready' : ''}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                setShowPanel(prev => !prev);
                            }}
                            style={{ cursor: 'pointer' }}
                            title="Click to open Minstrel Cadence Spells (drag to Action Bar or resolve)"
                        >
                            {/* Transparent generous hit area */}
                            <circle cx="260" cy="38" r="26" fill="transparent" pointerEvents="all" />

                            {/* Inlaid Circular Medallion (Flush with soundboard, no popout) */}
                            <circle
                                cx="260"
                                cy="38"
                                r="23"
                                fill={readyCount > 0 ? washed(GOOD, 0.22) : PAPER}
                                stroke={readyCount > 0 ? GOOD : RULE}
                                strokeWidth={readyCount > 0 ? "1.2" : "0.9"}
                            />
                            {/* Inner Etched Concentric Rosette */}
                            <circle
                                cx="260"
                                cy="38"
                                r="20"
                                fill="none"
                                stroke={readyCount > 0 ? GOOD : RULE}
                                strokeWidth="0.6"
                                strokeDasharray="3 2"
                            />

                            {/* Primary Status Text - balanced vertical fit */}
                            <text
                                x="260"
                                y="35"
                                textAnchor="middle"
                                fill={readyCount > 0 ? GOOD : INK}
                                fontFamily="'Cinzel', serif"
                                fontSize="9"
                                fontWeight="800"
                                letterSpacing="0.2"
                                pointerEvents="none"
                            >
                                {readyCount > 0 ? `♫ ${readyCount}` : `♫ ${totalBanked}`}
                            </text>

                            {/* Subtitle Action Text */}
                            <text
                                x="260"
                                y="45"
                                textAnchor="middle"
                                fill={readyCount > 0 ? GOOD : MUTED}
                                fontFamily="'Cinzel', serif"
                                fontSize="6.5"
                                fontWeight="700"
                                letterSpacing="0.8"
                                pointerEvents="none"
                            >
                                {readyCount > 0 ? 'READY' : 'CADENCE'}
                            </text>
                        </g>
                    </svg>
                </div>
                {renderHoverTooltip()}
                {renderCompactPanel()}
            </div>
        );
    };

    // Compact popover panel: full interactive Cadence Spells console + note tuner
    const renderCompactPanel = () => {
        if (!showPanel || !barRef.current) return null;
        const barRect = barRef.current.getBoundingClientRect();
        const frame = barRef.current.closest('.party-member-frame') || barRef.current.closest('.party-hud');
        const frameRect = frame ? frame.getBoundingClientRect() : barRect;
        const panelWidth = Math.min(340, Math.max(300, Math.round(frameRect.width) || 340));

        let left = frame ? frameRect.left : (barRect.left + (barRect.width / 2) - (panelWidth / 2));
        if (left < 10) left = 10;
        if (left + panelWidth > window.innerWidth - 10) left = window.innerWidth - panelWidth - 10;

        // Open below the frame and shrink to fit; flip above only when there is more room there.
        const anchorRect = frame ? frameRect : barRect;
        const below = window.innerHeight - anchorRect.bottom - 16;
        const above = anchorRect.top - 16;
        const openBelow = below >= 320 || below >= above;
        const maxPanelHeight = Math.max(220, Math.min(620, openBelow ? below : above));
        const top = openBelow ? anchorRect.bottom + 6 : Math.max(8, anchorRect.top - 6 - maxPanelHeight);

        return ReactDOM.createPortal(
            <div
                ref={panelRef}
                className="minstrel-cadence-modal minstrel-menu-container class-resource-menu"
                onMouseDown={(e) => { e.stopPropagation(); if (e.nativeEvent?.stopImmediatePropagation) e.nativeEvent.stopImmediatePropagation(); }}
                onClick={(e) => { e.stopPropagation(); if (e.nativeEvent?.stopImmediatePropagation) e.nativeEvent.stopImmediatePropagation(); }}
                onMouseEnter={(e) => { e.stopPropagation(); setShowStaffTooltip(false); }}
                onMouseMove={(e) => e.stopPropagation()}
                onMouseOver={(e) => e.stopPropagation()}
                style={{
                    position: 'fixed',
                    top: `${top}px`,
                    left: `${left}px`,
                    width: `${panelWidth}px`,
                    maxHeight: `${maxPanelHeight}px`,
                    overflowY: 'auto',
                    zIndex: 100000
                }}
            >
                <div className="cm" style={{ '--cm-accent': '#9a6a2a', '--cm-accent-deep': '#553510', '--cm-wash': '#f2e4c8' }}>
                    <header className="cm-head">
                        <span className={`cm-seal ${totalBanked === 0 ? 'is-quiet' : ''}`}>{readyCount > 0 ? readyCount : <i className="fas fa-music" aria-hidden="true"></i>}</span>
                        <div className="cm-titles">
                            <div className="cm-eyebrow">Minstrel Cadences</div>
                            <div className="cm-title">{readyCount > 0 ? `${readyCount} ready to resolve` : totalBanked > 0 ? 'Gathering notes' : 'Silence'}</div>
                            <div className="cm-sub">{readyCount > 0 ? 'Resolve one below, or drag it to your action bar.' : totalBanked > 0 ? 'Keep singing; no cadence is complete yet.' : 'Cast your songs to bank notes.'}</div>
                        </div>
                        <button type="button" className="cm-x" aria-label="Close cadences" onClick={(e) => { e.stopPropagation(); setShowPanel(false); }}>
                            <i className="fas fa-times" aria-hidden="true"></i>
                        </button>
                    </header>

                    <div className="cm-section">
                        Banked notes
                        <span className="cm-section-aside">{totalBanked} of {maxPerNote * notes.length}</span>
                    </div>
                    <div className="cm-notestaff" aria-label="Banked notes">
                        {notes.map((note, index) => {
                            const count = localNotes[index] || 0;
                            return (
                                <span key={index} className={`cm-staffnote ${count > 0 ? 'has-notes' : ''}`} style={{ '--note-color': note.color }} title={`${note.numeral} (${note.name || note.function}): ${count} banked`}>
                                    <span className="cm-staffnote-numeral">{note.numeral}</span>
                                    <span className="cm-staffnote-count">{count}</span>
                                </span>
                            );
                        })}
                    </div>

                    <div className="cm-section">
                        {learnedMode ? 'Your cadences' : 'Songbook'}
                        <span className="cm-section-aside">{learnedMode ? `${cadenceEntries.length} learned, ready first` : 'reference: all cadences'}</span>
                    </div>
                    {learnedMode && cadenceEntries.length === 0 && (
                        <p className="cm-line is-quiet">You have not learned a cadence yet. Cadences are spells you pick as you level; builder songs still bank notes for them.</p>
                    )}
                    <ul className="cm-cadences">
                        {[...cadenceEntries].sort((a, b) => Number(isCadenceReady(b)) - Number(isCadenceReady(a))).map((entry) => {
                            const ready = isCadenceReady(entry);
                            const spell = entry._spell || cadenceToSpell(entry, matrix);
                            const missing = Object.entries(entry.notes).filter(([numeral, reqCount]) => (noteCountByNumeral[numeral] || 0) < reqCount)
                                .map(([numeral, reqCount]) => `${numeral}${reqCount - (noteCountByNumeral[numeral] || 0) > 1 ? `×${reqCount - (noteCountByNumeral[numeral] || 0)}` : ''}`);
                            const effect = (entry.effectDescription || '').split(/(?<=[.!?])\s/)[0] || summarizeCadenceSpell(entry._spell || spell);
                            return (
                                <li
                                    key={entry.id}
                                    className={`cm-cadence ${ready ? 'is-ready' : ''}`}
                                    draggable={true}
                                    onDragStart={(e) => {
                                        if (!spell) return;
                                        e.dataTransfer.setData('application/json', JSON.stringify(spell));
                                        e.dataTransfer.setData('text/plain', JSON.stringify(spell));
                                        e.dataTransfer.effectAllowed = 'copy';
                                    }}
                                    onMouseEnter={() => handleCadHoverEnter(entry)}
                                    onMouseLeave={handleCadHoverLeave}
                                >
                                    <div className="cm-cadence-main">
                                        <span className="cm-cadence-name">{getSpellDisplayName(entry)}</span>
                                        {effect && <span className="cm-cadence-effect">{effect}</span>}
                                        <span className="cm-cadence-needs">
                                            {Object.entries(entry.notes).map(([numeral, reqCount]) => {
                                                const have = noteCountByNumeral[numeral] || 0;
                                                return (
                                                    <span key={numeral} className={`cm-need ${have >= reqCount ? 'is-met' : ''}`} title={`${numeral}: ${have} of ${reqCount}`}>
                                                        {numeral}{reqCount > 1 && <small>×{reqCount}</small>}
                                                    </span>
                                                );
                                            })}
                                            {!ready && missing.length > 0 && <span className="cm-cadence-missing">needs {missing.join(', ')}</span>}
                                        </span>
                                    </div>
                                    <div className="cm-cadence-actions">
                                        <button
                                            type="button"
                                            className="cm-cadence-resolve"
                                            disabled={!ready || !canEdit}
                                            onClick={(e) => { e.stopPropagation(); resolveCadence(entry); }}
                                            title={ready ? `Resolve ${getSpellDisplayName(entry)}` : `Missing ${missing.join(', ')}`}
                                        >
                                            Resolve
                                        </button>
                                        <button
                                            type="button"
                                            className="cm-cadence-bar"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (!spell) return;
                                                window.dispatchEvent(new CustomEvent('spell-action-bar-assign-item', { detail: { spell, autoFindSlot: true } }));
                                                useChatStore.getState().addCombatNotification?.({
                                                    type: 'system',
                                                    sender: 'Action Bar',
                                                    content: `Added ${getSpellDisplayName(entry)} to Action Bar.`,
                                                    timestamp: new Date().toISOString()
                                                });
                                            }}
                                            title="Add to Action Bar"
                                            aria-label={`Add ${getSpellDisplayName(entry)} to the action bar`}
                                        >
                                            To bar
                                        </button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>

                    {learnedMode && (
                        <>
                            <div className="cm-section">
                                Your songs
                                <span className="cm-section-aside">{knownSongs.length ? 'cast these to bank notes' : 'none learned yet'}</span>
                            </div>
                            {knownSongs.length === 0 ? (
                                <p className="cm-line is-quiet">Builder songs you learn appear here with the notes they bank.</p>
                            ) : (
                                <ul className="cm-spells">
                                    {knownSongs.map((song) => {
                                        const canCastP9 = !showcase && canEdit && song._spell && isP9Routed(song._spell);
                                        return (
                                            <li key={song.id} className="cm-spell is-builder cm-song" title={`${getSpellDisplayName(song)} banks ${song.generates.map(g => `${g.count} ${g.note}`).join(' and ')}`}>
                                                <span className="cm-spell-name">{getSpellDisplayName(song)}</span>
                                                <span className="cm-song-notes">
                                                    {song.generates.map((g) => {
                                                        const note = notes.find(n => n.numeral === g.note);
                                                        return <span key={g.note} className="cm-need is-met" style={note ? { '--note-color': note.color } : undefined}>{g.note}{g.count > 1 && <small>×{g.count}</small>}</span>;
                                                    })}
                                                </span>
                                                {canCastP9 && (
                                                    <button
                                                        type="button"
                                                        className="cm-cadence-resolve"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (routeSpellCast(song._spell, { producer: 'minstrel' })) {
                                                                setShowPanel(false);
                                                            }
                                                        }}
                                                        title={`Cast ${getSpellDisplayName(song)}`}
                                                    >
                                                        Cast
                                                    </button>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </>
                    )}

                    {canEdit && (
                        <details className="cm-notes">
                            <summary>Adjust banked notes by hand</summary>
                            <div className="cm-notebank">
                                {notes.map((note, index) => {
                                    const count = localNotes[index] || 0;
                                    return (
                                        <div key={index} className={`cm-note ${count > 0 ? 'has-notes' : ''}`} style={{ '--note-color': note.color }}>
                                            <span className="cm-note-numeral">{note.numeral}</span>
                                            <span className="cm-note-count">{count}</span>
                                            <span className="cm-note-steps">
                                                <button type="button" onClick={(e) => { e.stopPropagation(); adjustNote(index, -1); }} disabled={count === 0} title={`Decrease ${note.numeral}`} aria-label={`Decrease ${note.numeral}`}>−</button>
                                                <button type="button" onClick={(e) => { e.stopPropagation(); adjustNote(index, 1); }} disabled={count >= maxPerNote} title={`Increase ${note.numeral}`} aria-label={`Increase ${note.numeral}`}>+</button>
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="cm-foot">
                                <button type="button" className="context-menu-button quiet" onClick={(e) => { e.stopPropagation(); clearAll(); }} disabled={totalBanked === 0}>
                                    <i className="fas fa-undo" aria-hidden="true"></i> Clear all notes
                                </button>
                            </div>
                            <p>For rulings and mistakes. In play, your songs bank notes and resolving a cadence spends them.</p>
                        </details>
                    )}
                    <details className="cm-notes">
                        <summary>How cadences work</summary>
                        <p>Your songs bank notes. A cadence resolves when you hold every note it needs, and spends exactly those notes.</p>
                        <p>Cadences are spells you learn as you level; only the ones you know appear here. Hover a cadence for its full spell card, or drag it to your action bar.</p>
                    </details>
                    {renderCadenceTooltip()}
                </div>
            </div>,
            document.body
        );
    };

    // ========================================================================
    // FULL MODE: header + note grid + (collapsible) cadence chips
    // ========================================================================
    const renderCadenceSection = () => (
        <div className="minstrel-cadence-collapsible">
            <button
                className="minstrel-cadence-toggle"
                onClick={(e) => { e.stopPropagation(); setShowCadences(!showCadences); }}
                title={showCadences ? 'Hide cadences' : 'Show all 10 cadences'}
            >
                <i className={`fas ${showCadences ? 'fa-chevron-up' : 'fa-chevron-down'}`} />
                <span>{showCadences ? 'Hide Cadences' : 'Show Available Cadences (10)'}</span>
                {readyCount > 0 && <span className="minstrel-cadence-toggle-count">{readyCount} ready</span>}
            </button>
            {showCadences && renderCadenceChips()}
        </div>
    );

    const renderFull = () => (
        <div className={`class-resource-bar musical-notes-combo ${size} ${showcase ? 'showcase-mode' : ''}`}>
            <div
                className="minstrel-container"
                ref={barRef}
                onMouseEnter={() => setShowStaffTooltip(true)}
                onMouseLeave={() => setShowStaffTooltip(false)}
            >
                {renderHeader()}
                {renderNoteGrid()}
                {renderCadenceSection()}
                {!showcase && canEdit && (
                    <div className="minstrel-footer">
                        <button className="minstrel-footer-btn" onClick={(e) => { e.stopPropagation(); clearAll(); }} disabled={totalBanked === 0}>
                            <i className="fas fa-times" /> Clear All
                        </button>
                    </div>
                )}
            </div>
            {renderHoverTooltip()}
            {renderEditMenu()}
        </div>
    );

    if (isCompact) {
        return renderCompactRow();
    }
    return renderFull();
};

export default MinstrelResourceBar;
