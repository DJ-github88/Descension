import React, { useState, useEffect, useCallback, useRef } from 'react';
import DiceSelectionBar from './DiceSelectionBar';
import PhysicsDiceScene from './PhysicsDiceScene';
import PhysicsCoinScene, { COIN_THEMES } from './PhysicsCoinScene';
import PhysicsCardScene, { CARD_THEMES, cardLabel } from './PhysicsCardScene';
import useDiceStore from '../../store/diceStore';
import useChatStore from '../../store/chatStore';
import useCharacterStore from '../../store/characterStore';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import { saveDiceRoll } from '../../services/firebase/diceRollHistoryService';
import { ROLLABLE_TABLES } from '../../constants/rollableTables';
import { WEAPON_FACE_TEXT } from '../character-sheet/Skills';
import './DiceRollingSystem.css';

// Faces on one die of the given type ("dpercent" is the 00–90 tens die).
const dieSides = (type) => {
  if (type === 'dpercent') return 10;
  return parseInt(String(type).replace('d', ''), 10) || 20;
};

// Software roll matching what the physical die would report.
const softRollValue = (type) => {
  if (type === 'dpercent') return Math.floor(Math.random() * 10) * 10;
  return Math.floor(Math.random() * dieSides(type)) + 1;
};

const DiceRollingSystem = ({ hideSelectionBar = false }) => {
  const isRolling = useDiceStore((s) => s.isRolling);
  const rollId = useDiceStore((s) => s.rollId);
  const diceColor = useDiceStore((s) => s.diceColor);
  const activePreset = useDiceStore((s) => s.activePreset);
  const startRoll = useDiceStore((s) => s.startRoll);
  const finishRoll = useDiceStore((s) => s.finishRoll);
  const getFormattedRollString = useDiceStore((s) => s.getFormattedRollString);
  const coinFlip = useDiceStore((s) => s.coinFlip);
  const cardDraw = useDiceStore((s) => s.cardDraw);

  const addCombatNotification = useChatStore((s) => s.addCombatNotification);
  const characterName = useCharacterStore((state) => state.name);
  const currentCharacterId = useCharacterStore((state) => state.currentCharacterId);
  const currentRoomId = useGameStore((state) => state.multiplayerRoom?.id);
  const { user } = useAuthStore();

  const [show3DScene, setShow3DScene] = useState(false);
  const [diceToRoll, setDiceToRoll] = useState([]);
  // The dice + context of the roll on the table, so Reroll repeats it exactly
  // (finishRoll clears rollContext, and a skill roll's dice may differ from
  // whatever the dice panel has selected by then).
  const lastRollRef = useRef(null);

  const handleDismiss = useCallback(() => {
    setShow3DScene(false);
    setDiceToRoll([]);
  }, []);

  // Independent explosion for a single die's initial roll.
  // Returns the post-explosion total and the chain of contributing rolls.
  // Each die is checked on its own face value (not the running sum), so a
  // non-max roll that happens to bring the sum over the die size does NOT
  // trigger another explosion.
  const explodeDie = (initial, dieSize) => {
    if (initial !== dieSize) return { value: initial, rolls: [initial], exploded: false };
    let lastRoll = initial;
    const rolls = [initial];
    let guard = 0;
    while (lastRoll === dieSize && guard++ < 20) {
      const extra = Math.floor(Math.random() * dieSize) + 1;
      rolls.push(extra);
      lastRoll = extra;
    }
    return { value: rolls.reduce((s, r) => s + r, 0), rolls, exploded: rolls.length > 1 };
  };

  // Table entry "quality" priority for advantage/disadvantage on table rolls.
  // Higher number = better outcome. Falls back to numeric range midpoint.
  const entryPriority = (entry) => {
    const rank = { 'total-failure': 0, failure: 1, normal: 2, success: 3, critical: 4 };
    if (entry?.type && rank[entry.type] !== undefined) return rank[entry.type];
    if (entry?.roll) return (entry.roll[0] + entry.roll[1]) / 200;
    return 0;
  };

  const finishAllRolls = useCallback(async (results) => {
    const diceStoreState = useDiceStore.getState();
    const rollContext = diceStoreState.rollContext;

    finishRoll(results);

    const rollString = getFormattedRollString();
    const total = results.reduce((sum, result) => sum + result.value, 0);

    // If it's a skill check, handle it with its own beautiful logic!
    if (rollContext && rollContext.type === 'skill') {
      const { skillId, skillName, rollType, tableId, weaponType, dieSize, dieKey, mode } = rollContext;
      const isAdv = mode === 'advantage' || mode === 'double-advantage';
      const isDis = mode === 'disadvantage' || mode === 'double-disadvantage';
      const isMulti = isAdv || isDis; // any mode that picks 1 of N

      // Human-readable mode label for the chip / breakdown message.
      const MODE_LABEL = {
        'normal':              '',
        'advantage':           ' (Advantage)',
        'disadvantage':        ' (Disadvantage)',
        'double-advantage':    ' (Double Advantage)',
        'double-disadvantage': ' (Double Disadvantage)',
      };

      if (rollType === 'simple') {
        // Explode each die independently. Then aggregate per the roll mode:
        //  normal               -> sum (single die value when quantity=1)
        //  advantage            -> max of the post-explosion values
        //  disadvantage         -> min of the post-explosion values
        //  double-advantage      -> max of 3 post-explosion values
        //  double-disadvantage   -> min of 3 post-explosion values
        const exploded = results.map((r) => {
          const size = parseInt(String(r.type).replace('d', ''), 10) || dieSize;
          return { type: r.type, raw: r.value, ...explodeDie(r.value, size) };
        });

        let chosen;
        let discarded = []; // array of discarded exploded-die entries
        if (!isMulti || exploded.length === 1) {
          const summed = exploded.reduce((s, e) => s + e.value, 0);
          const allRolls = exploded.flatMap((e) => e.rolls);
          const explodedAny = exploded.some((e) => e.exploded);
          chosen = { 
            value: summed, 
            label: allRolls.length > 1 ? `${allRolls.join(' + ')} = ${summed}` : String(summed), 
            rolls: allRolls, 
            exploded: explodedAny, 
            source: mode 
          };
        } else {
          const sorted = [...exploded].sort((a, b) => a.value - b.value);
          // Keep the highest (advantage) or lowest (disadvantage). All other
          // dice are discarded and listed in the breakdown.
          const keepIdx = isAdv ? sorted.length - 1 : 0;
          const kept = sorted[keepIdx];
          chosen = { 
            value: kept.value, 
            label: kept.rolls.length > 1 ? `${kept.rolls.join(' + ')} = ${kept.value}` : String(kept.value), 
            rolls: kept.rolls, 
            exploded: kept.exploded, 
            source: mode 
          };
          discarded = sorted.filter((_, i) => i !== keepIdx);
        }

        const skillMod = typeof rollContext.modifier === 'number' ? rollContext.modifier : 0;
        const finalTotal = chosen.value + skillMod;
        const modeLabel = MODE_LABEL[mode] || '';
        const discardedNote = discarded.length > 0
          ? ` Kept ${chosen.value} over ${discarded.map((d) => d.rolls.length > 1 ? `(${d.rolls.join('+')}=${d.value})` : d.value).join(', ')}.`
          : '';
        const breakdownSummary = rollContext.modifierBreakdown?.breakdownSummary || '';
        const sourceNote = breakdownSummary ? ` [${breakdownSummary}]` : '';

        // Precise mathematical breakdown
        const dieMath = chosen.exploded
          ? `d${dieSize} [${chosen.rolls.join(' + ')} (Exploded = ${chosen.value})]`
          : `d${dieSize} [${chosen.value}]`;
        const modMath = skillMod !== 0
          ? ` + Mod (${skillMod >= 0 ? `+${skillMod}` : skillMod}) = ${finalTotal}`
          : '';
        const fullFormulaText = `${dieMath}${modMath}`;
        const message = `Rolled ${finalTotal} • ${fullFormulaText}${sourceNote}${modeLabel}.${discardedNote}`;

        // Save skill outcome to the Zustand store so PhysicsDiceScene renders it!
        useDiceStore.setState({
          skillOutcome: {
            skillName,
            message,
            flavor: chosen.exploded ? `💥 Exploding Die! Rolled ${chosen.rolls.join(' + ')} = ${chosen.value}` : '',
            type: 'rolled',
            mode: mode,
            chosenValue: finalTotal,
            rawDieValue: chosen.value,
            dieMath: fullFormulaText,
            modifierSummary: breakdownSummary,
            modifierBreakdown: rollContext.modifierBreakdown || null,
            discardedValue: discarded[0]?.value ?? null,
            discardedValues: discarded.map((d) => d.value),
            dieSize
          }
        });

        // Add to the shared combat log (table rolls already did; simple skill
        // rolls used to stay local, so the rest of the table never saw them).
        addCombatNotification({
          id: `skill_roll_${Date.now()}`,
          type: 'combat_resource',
          attacker: characterName || 'Player',
          message: `${characterName || 'Player'} rolled ${finalTotal} for ${skillName}: ${fullFormulaText}${sourceNote}${modeLabel}${discardedNote}`,
          timestamp: new Date().toISOString()
        });
      } else if (rollType === 'table') {
        const table = ROLLABLE_TABLES[tableId];

        if (table) {
          // Look up the table entry for EACH die independently. The die size
          // for weapon mastery is always d8 (single lookup range), but for
          // other table skills each die contributes its face value to a total
          // that is then mapped to a [lo,hi] range.
          const lookupEntryFor = (total) => table.table.find((e) => total >= e.roll[0] && total <= e.roll[1]);

          const candidates = results.map((r) => {
            const totalForDie = r.value; // d8 table: each die = its face
            const entry = lookupEntryFor(totalForDie);
            return { value: totalForDie, entry };
          }).filter((c) => c.entry);

          if (candidates.length > 0) {
            let chosen;
            let discarded = []; // all discarded candidates
            if (!isMulti || candidates.length === 1) {
              chosen = candidates[0];
            } else {
              const sorted = [...candidates].sort((a, b) => entryPriority(a.entry) - entryPriority(b.entry));
              const keepIdx = isAdv ? sorted.length - 1 : 0;
              chosen = sorted[keepIdx];
              discarded = sorted.filter((_, i) => i !== keepIdx);
            }

            let resultText = chosen.entry.result;
            if (skillId === 'weaponMastery') {
              const faceText = WEAPON_FACE_TEXT[weaponType]?.[Math.min(20, Math.max(1, chosen.value))];
              resultText = faceText || chosen.entry.result;
            }

            const modeLabel = MODE_LABEL[mode] || '';
            const discardedNote = discarded.length > 0
              ? ` Kept ${chosen.value} (${chosen.entry.type}) over ${discarded.map((d) => `${d.value} (${d.entry.type})`).join(', ')}.`
              : '';
            const message = `Rolled ${chosen.value} on ${skillName} Table${modeLabel}.${discardedNote}`;

            // Save skill outcome to the Zustand store so PhysicsDiceScene renders it!
            useDiceStore.setState({
              skillOutcome: {
                skillName,
                message,
                flavor: resultText,
                type: chosen.entry.type,
                mode: mode,
                chosenValue: chosen.value,
                discardedValue: discarded[0]?.value ?? null,
                discardedValues: discarded.map((d) => d.value),
                dieSize
              }
            });

            // Add to combat chat log with custom message
            addCombatNotification({
              id: `skill_roll_${Date.now()}`,
              type: 'combat_resource',
              attacker: characterName || 'Player',
              message: `${characterName || 'Player'} rolled ${chosen.value} on ${skillName} Table (${table.name})${modeLabel}${discardedNote}: "${resultText}"`,
              timestamp: new Date().toISOString()
            });
          }
        }
      }
    } else {
      // Default notification for manual rolls
      addCombatNotification({
        type: 'dice_roll',
        sender: characterName || 'Player',
        rollString: rollString,
        diceResults: results,
        total: total,
        timestamp: new Date().toISOString()
      });
    }

    if (user && !user.isGuest && currentCharacterId) {
      try {
        const rollData = {
          dice: diceStoreState.selectedDice,
          results: results,
          total: total,
          rollString: rollString,
          rollType: rollContext ? 'skill' : 'manual',
          context: rollContext,
          isPublic: true
        };

        await saveDiceRoll(user.uid, currentCharacterId, currentRoomId, rollData);
      } catch (error) {
        console.error('Failed to save dice roll to Firebase:', error);
      }
    }
  }, [finishRoll, getFormattedRollString, addCombatNotification, characterName, user, currentCharacterId, currentRoomId]);

  // The roll effect below must only fire for a NEW roll. It used to depend on
  // finishAllRolls, whose identity changes with the character name / user /
  // room — any of those changing mid-roll re-threw the dice.
  const finishAllRollsRef = useRef(finishAllRolls);
  finishAllRollsRef.current = finishAllRolls;

  useEffect(() => {
    const selectedDice = useDiceStore.getState().selectedDice;
    if (isRolling && selectedDice.length > 0) {
      lastRollRef.current = {
        dice: selectedDice.map((d) => ({ ...d })),
        context: useDiceStore.getState().rollContext,
      };
      const expandedDice = selectedDice.flatMap(die => {
        const diceArray = [];
        for (let i = 0; i < die.quantity; i++) {
          if (die.type === 'd100') {
            diceArray.push({
              id: `${die.id}_${i}_pct`,
              type: 'dpercent',
              quantity: 1,
              isPercentilePair: true,
              pairIndex: 0
            });
            diceArray.push({
              id: `${die.id}_${i}_d10`,
              type: 'd10',
              quantity: 1,
              isPercentilePair: true,
              pairIndex: 1
            });
          } else {
            diceArray.push({
              id: `${die.id}_${i}`,
              type: die.type,
              quantity: 1
            });
          }
        }
        return diceArray;
      });
      setDiceToRoll(expandedDice);
      setShow3DScene(true);

      // ── Safety timeout ─────────────────────────────────────────────────────
      // If PhysicsDiceScene never fires onRollComplete (canvas zero-size, WebGL
      // init failure, die permanently stuck past the 8-s per-die timeout), we
      // still need to resolve the roll so it posts to chat and clears the store.
      // 12 s is generous — the physics timeout is 8 s, so this only triggers
      // when something is genuinely broken.
      const rollSnapshot = [...selectedDice];
      const fallbackTimer = setTimeout(() => {
        if (useDiceStore.getState().isRolling) {
          console.warn('[DiceRollingSystem] Fallback timeout: physics scene did not resolve. Generating software roll.');
          const softResults = rollSnapshot.flatMap(die => {
            const results = [];
            for (let i = 0; i < die.quantity; i++) {
              results.push({
                id: `${die.id}_fallback_${i}`,
                type: die.type,
                value: softRollValue(die.type),
              });
            }
            return results;
          });
          setShow3DScene(false);
          setDiceToRoll([]);
          finishAllRollsRef.current(softResults);
        }
      }, 12000);

      // Clean up the timer the moment the 3D scene reports completion first.
      return () => clearTimeout(fallbackTimer);
    }
    return undefined;
  }, [isRolling, rollId]);

  const handleRollComplete = useCallback((results) => {
    finishAllRollsRef.current(results);
  }, []);

  // Reroll: put the same dice back and roll again with the same context.
  const handleReroll = useCallback(() => {
    const last = lastRollRef.current;
    if (!last || useDiceStore.getState().isRolling) return;
    useDiceStore.setState({ selectedDice: last.dice.map((d) => ({ ...d })) });
    startRoll(last.context ? { ...last.context } : null);
  }, [startRoll]);

  // ── Coin flips ───────────────────────────────────────────────────────────
  // The flip runs here (always mounted) rather than inside the dice panel, so
  // closing the panel or clicking the map mid-flip no longer cancels it.
  const handleFlipComplete = useCallback((results) => {
    const flip = useDiceStore.getState().coinFlip;
    const headsCount = results.filter((c) => c.result === 'heads').length;
    const tailsCount = results.length - headsCount;
    useDiceStore.getState().finishCoinFlip(results);
    addCombatNotification({
      type: 'coin_flip',
      sender: characterName || 'Player',
      flipCount: results.length,
      headsCount,
      tailsCount,
      results: results.map((c) => (c.result === 'heads' ? 'Heads' : 'Tails')).join(', '),
      theme: COIN_THEMES[flip?.theme]?.name || flip?.theme || '',
      timestamp: new Date().toISOString(),
    });
  }, [addCombatNotification, characterName]);

  const handleCoinDismiss = useCallback(() => {
    useDiceStore.getState().clearCoinFlip();
  }, []);

  // ── Card draws ───────────────────────────────────────────────────────────
  // Posted to the shared combat log once every card is face up (immediately
  // after the deal, or when the last face-down card is turned).
  const cardPostedRef = useRef(null);
  const postCardDraw = useCallback((draw, revealedFlags) => {
    if (!draw || cardPostedRef.current === draw.id) return;
    cardPostedRef.current = draw.id;
    const summary = draw.cards
      .map((c, i) => (revealedFlags[i] ? cardLabel(c) : 'face down'))
      .join(', ');
    useDiceStore.getState().finishCardDraw(summary);
    addCombatNotification({
      type: 'card_draw',
      sender: characterName || 'Player',
      drawCount: draw.cards.length,
      cards: summary,
      theme: CARD_THEMES[draw.theme]?.name || draw.theme || '',
      timestamp: new Date().toISOString(),
    });
  }, [addCombatNotification, characterName]);

  const handleCardsRevealed = useCallback(() => {
    const draw = useDiceStore.getState().cardDraw;
    if (draw) postCardDraw(draw, draw.cards.map(() => true));
  }, [postCardDraw]);

  const handleCardDismiss = useCallback((revealedFlags) => {
    // Clearing a hand that still has face-down cards records the draw with
    // the unturned cards kept secret.
    const draw = useDiceStore.getState().cardDraw;
    if (draw && cardPostedRef.current !== draw.id) {
      const flags = Array.isArray(revealedFlags) ? revealedFlags : draw.cards.map(() => !draw.manual);
      postCardDraw(draw, flags);
    }
    useDiceStore.getState().clearCardDraw();
  }, [postCardDraw]);


  useEffect(() => {
    const handleKeyPress = (event) => {
      if (event.key !== 'Escape') return;
      if (show3DScene) {
        setShow3DScene(false);
        setDiceToRoll([]);
        if (isRolling) {
          finishRoll([]);
        }
      }
      // Coins and cards clear on Esc once they're down (a flip in the air or a
      // hand still being dealt finishes first).
      const { coinFlip: flip, lastCoinFlip, cardDraw: hand, lastCardDraw } = useDiceStore.getState();
      if (flip && lastCoinFlip?.id === flip.id) {
        useDiceStore.getState().clearCoinFlip();
      }
      if (hand && lastCardDraw?.id === hand.id) {
        useDiceStore.getState().clearCardDraw();
      }
    };

    window.addEventListener('keydown', handleKeyPress);
    return () => window.removeEventListener('keydown', handleKeyPress);
  }, [show3DScene, isRolling, finishRoll]);

  return (
    <div className="dice-rolling-system">
      {!hideSelectionBar && <DiceSelectionBar />}

      <PhysicsDiceScene
        diceToRoll={diceToRoll}
        diceColor={diceColor}
        activePreset={activePreset}
        onRollComplete={handleRollComplete}
        onDismiss={handleDismiss}
        onReroll={handleReroll}
        isVisible={show3DScene && diceToRoll.length > 0}
      />

      {coinFlip && (
        <PhysicsCoinScene
          flip={coinFlip}
          onFlipComplete={handleFlipComplete}
          onDismiss={handleCoinDismiss}
        />
      )}

      {cardDraw && (
        <PhysicsCardScene
          draw={cardDraw}
          onAllRevealed={handleCardsRevealed}
          onDismiss={handleCardDismiss}
        />
      )}
    </div>
  );
};

export default DiceRollingSystem;
