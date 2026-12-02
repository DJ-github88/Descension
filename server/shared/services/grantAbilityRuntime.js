/**
 * Shared Pure Signed Grant Runtime (`grant-ability:v1`)
 *
 * Maps approved talent-tree and heritage/ancestry grants directly onto the
 * canonical Wizard definition/descriptor shapes (`authored-immediate:v1`,
 * `authored-immediate:v2`, `authored-effect:v1`) so every signed grant
 * executes through the exact same approval, payment, target consent, and P7
 * consequence pipeline as a Wizard ability — never a parallel executor.
 *
 * Mirrored to `server/shared/services/grantAbilityRuntime.js` via `sync-shared.js`.
 */
const { canonical, sha256Hex } = require('./canonicalHash');
const {
  CAPABILITY,
  FORMULA_CAPABILITY,
  FORMULA_COMPILER,
  EFFECT_CAPABILITY,
  CLASS_IDS,
  readFormula,
  readScaledFormula,
  formulaAttributes,
  actionId
} = require('./authoredAbility');

const APPROVAL_REF = 'mythrill-a39-grant-runtime-v1';
const RULESET_ID = 'prism';
const RULESET_VERSION = 'cr-a1a-pilot-1';

const IMMEDIATE_V1_COMPILER = 'cr-a1a-1';
const IMMEDIATE_V1_HASH_PREFIX = 'mythrill:authored-definition:v1\n';
const FORMULA_PAYMENT_COMPILER = 'p14-m4b-class-payment-1';
const FORMULA_V2_HASH_PREFIX = `mythrill:${FORMULA_CAPABILITY}\n`;
const EFFECT_V1_COMPILER = 'p14-a10-effect-1';
const EFFECT_V1_HASH_PREFIX = 'mythrill:authored-effect:v1\n';

const AUTH_ID_PATTERN = /^authored:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):([1-9][0-9]*):([0-9a-f]{64})$/i;

const clone = (value) => JSON.parse(JSON.stringify(value));

const normalizeClassId = (className) => {
  const clean = String(className || '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/ /g, '_');
  return CLASS_IDS.includes(clean) ? clean : '';
};

const SIGNED_GRANT_CATALOG = Object.freeze({
  // ── Talent Tree Grants ────────────────────────────────────────────────────
  'talent-spell-zl_t1_sols_judgment': Object.freeze({
    grantId: 'talent-spell-zl_t1_sols_judgment',
    grantKind: 'talent',
    signed: true,
    approvalRef: APPROVAL_REF,
    classId: 'martyr',
    talentId: 'zl_t1_sols_judgment',
    requires: Object.freeze([]),
    maxRanks: 3,
    definitionId: 'a3900001-0001-4000-8000-000000000001',
    name: 'Sol\'s Judgment',
    description: 'Spend 1 AP and 1 Devotion: Strike a target within 30 feet with solar fire.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'enemy' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'damage', formula: '1d8', damageTypes: Object.freeze(['sacred']) }),
        classPayment: Object.freeze({ domain: 'devotionGauge', price: Object.freeze({ cost: 1, gain: 0, required: 1 }) })
      }),
      2: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'enemy' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'damage', formula: '2d6', damageTypes: Object.freeze(['sacred']) }),
        classPayment: Object.freeze({ domain: 'devotionGauge', price: Object.freeze({ cost: 1, gain: 0, required: 1 }) })
      }),
      3: Object.freeze({
        unsupportedRankReason: 'Sol\'s Judgment Rank 3 adds an ally +1-to-hit illumination aura that stays manual.'
      })
    })
  }),

  'talent-spell-rdm_t1_lay_on_hands': Object.freeze({
    grantId: 'talent-spell-rdm_t1_lay_on_hands',
    grantKind: 'talent',
    signed: true,
    approvalRef: APPROVAL_REF,
    classId: 'martyr',
    talentId: 'rdm_t1_lay_on_hands',
    requires: Object.freeze([]),
    maxRanks: 3,
    definitionId: 'a3900001-0002-4000-8000-000000000002',
    name: 'Lay on Hands',
    description: 'Spend 1 AP and 1 Devotion: Lay hands on a creature within 5 feet to restore Hit Points.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 5, restriction: 'ally' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'healing', formula: '1d8' }),
        classPayment: Object.freeze({ domain: 'devotionGauge', price: Object.freeze({ cost: 1, gain: 0, required: 1 }) }),
        targetRoute: 'primary-pc-healing'
      }),
      2: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 5, restriction: 'ally' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'healing', formula: '2d6' }),
        classPayment: Object.freeze({ domain: 'devotionGauge', price: Object.freeze({ cost: 1, gain: 0, required: 1 }) }),
        targetRoute: 'primary-pc-healing'
      }),
      3: Object.freeze({
        unsupportedRankReason: 'Lay on Hands Rank 3 converts overhealing into temporary HP (up to 4), which stays manual.'
      })
    })
  }),

  'talent-spell-rdm_t2_cure_wounds': Object.freeze({
    grantId: 'talent-spell-rdm_t2_cure_wounds',
    grantKind: 'talent',
    signed: true,
    approvalRef: APPROVAL_REF,
    classId: 'martyr',
    talentId: 'rdm_t2_cure_wounds',
    requires: Object.freeze(['rdm_t1_lay_on_hands']),
    maxRanks: 3,
    definitionId: 'a3900001-0003-4000-8000-000000000003',
    name: 'Sacred Mending',
    description: 'Spend 1 AP and 1 Devotion: Channel soothing radiant energy into an ally within 30 feet.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'ally' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'healing', formula: '1d8 + 2' }),
        classPayment: Object.freeze({ domain: 'devotionGauge', price: Object.freeze({ cost: 1, gain: 0, required: 1 }) }),
        targetRoute: 'primary-pc-healing'
      }),
      2: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'ally' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'healing', formula: '2d6 + 2' }),
        classPayment: Object.freeze({ domain: 'devotionGauge', price: Object.freeze({ cost: 1, gain: 0, required: 1 }) }),
        targetRoute: 'primary-pc-healing'
      }),
      3: Object.freeze({
        unsupportedRankReason: 'Sacred Mending Rank 3 also removes 1 bleed effect, which stays manual.'
      })
    })
  }),

  'talent-spell-cc_t1_sonic_lance': Object.freeze({
    grantId: 'talent-spell-cc_t1_sonic_lance',
    grantKind: 'talent',
    signed: true,
    approvalRef: APPROVAL_REF,
    classId: 'minstrel',
    talentId: 'cc_t1_sonic_lance',
    requires: Object.freeze([]),
    maxRanks: 3,
    definitionId: 'a3900001-0004-4000-8000-000000000004',
    name: 'Sonic Lance',
    description: 'Cast a focused sonic lance at an enemy within 45 feet, dealing storm damage and generating Note V and Note I.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 45, restriction: 'enemy' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 4 }),
        effect: Object.freeze({ kind: 'damage', formula: '2d8', damageTypes: Object.freeze(['storm']) }),
        classPayment: Object.freeze({ domain: 'musicalNotes', price: Object.freeze({ costs: Object.freeze([]), gains: Object.freeze(['V', 'I']) }) })
      }),
      2: Object.freeze({
        unsupportedRankReason: 'Sonic Lance Rank 2+ ignores enemy armor (and Rank 3 resets cooldown on critical hit), which stays manual.'
      }),
      3: Object.freeze({
        unsupportedRankReason: 'Sonic Lance Rank 2+ ignores enemy armor (and Rank 3 resets cooldown on critical hit), which stays manual.'
      })
    })
  }),

  // ── Heritage / Ancestry Grants ────────────────────────────────────────────
  drall_slag_cast: Object.freeze({
    grantId: 'drall_slag_cast',
    grantKind: 'heritage',
    signed: true,
    approvalRef: APPROVAL_REF,
    heritageId: 'drall_fexric',
    rowId: 'rig',
    legacyEligible: false,
    definitionId: 'a3900002-0001-4000-8000-000000000001',
    name: 'Slag-Cast',
    description: 'Fling a blob of molten slag at a creature within 15 ft: 1d6 ember damage and -10 ft speed until the end of its next turn.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: EFFECT_CAPABILITY,
        schemaVersion: 3,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 15, restriction: 'any' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effects: Object.freeze({
          direct: Object.freeze({ kind: 'damage', formula: '1d6', damageTypes: Object.freeze(['ember']) }),
          condition: Object.freeze({ kind: 'movement', feet: -10, label: 'Slag-Cast' })
        }),
        timing: Object.freeze({
          expiryPolicy: 'target-next-end',
          durationText: 'Until the end of the target\'s next turn',
          authoredDuration: null,
          gmNote: 'Once per short rest (GM-managed); -10 ft movement expires automatically at the target\'s next turn end.'
        })
      })
    })
  }),

  glass_shard_volley_mistwoven: Object.freeze({
    grantId: 'glass_shard_volley_mistwoven',
    grantKind: 'heritage',
    signed: true,
    approvalRef: APPROVAL_REF,
    heritageId: 'tethered_mimir',
    rowId: 'strike',
    legacyEligible: true,
    definitionId: 'a3900002-0002-4000-8000-000000000002',
    name: 'Glass-Shard Volley',
    description: 'Hurl sharp shards of fulgurite storm-glass at a target within 30 feet, dealing 1d4 + Agility storm damage.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'enemy' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'damage', formula: '1d4 + agility', damageTypes: Object.freeze(['storm']) })
      })
    })
  }),

  crypt_pulse_clean: Object.freeze({
    grantId: 'crypt_pulse_clean',
    grantKind: 'heritage',
    signed: true,
    approvalRef: APPROVAL_REF,
    heritageId: 'clean_vreken',
    rowId: 'song',
    legacyEligible: true,
    definitionId: 'a3900002-0003-4000-8000-000000000003',
    name: 'Crypt-Pulse',
    description: 'Channel ancestral fungal-light through your hands to heal a creature you touch for 1d8 + Spirit HP.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: FORMULA_CAPABILITY,
        schemaVersion: 4,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 5, restriction: 'ally' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 2 }),
        effect: Object.freeze({ kind: 'healing', formula: '1d8 + spirit' }),
        targetRoute: 'primary-pc-healing'
      })
    })
  }),

  pact_flame_velun: Object.freeze({
    grantId: 'pact_flame_velun',
    grantKind: 'heritage',
    signed: true,
    approvalRef: APPROVAL_REF,
    heritageId: 'velun_neth',
    rowId: 'flame',
    legacyEligible: true,
    definitionId: 'a3900002-0004-4000-8000-000000000004',
    name: 'Pact-Flame',
    description: 'Invoke Morvane authority against an oath-breaker within 30 feet, dealing 2d6 wyrd damage.',
    ranks: Object.freeze({
      1: Object.freeze({
        capability: CAPABILITY,
        schemaVersion: 1,
        targeting: Object.freeze({ kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'enemy' }),
        resourceCost: Object.freeze({ actionPoints: 1, mana: 0 }),
        effect: Object.freeze({ kind: 'damage', formula: '2d6', damageTypes: Object.freeze(['wyrd']) })
      })
    })
  })
});

const BY_DEFINITION_ID = Object.freeze(
  Object.values(SIGNED_GRANT_CATALOG).reduce((acc, spec) => {
    acc[spec.definitionId.toLowerCase()] = spec;
    return acc;
  }, {})
);

function listSignedGrants() {
  return Object.values(SIGNED_GRANT_CATALOG);
}

function parseGrantActionId(id) {
  if (typeof id !== 'string') { return null; }
  const match = AUTH_ID_PATTERN.exec(id);
  if (!match) { return null; }
  const spec = BY_DEFINITION_ID[match[1].toLowerCase()] || null;
  if (!spec) { return null; }
  return {
    spec,
    definitionId: match[1].toLowerCase(),
    definitionVersion: Number(match[2]),
    definitionHash: match[3].toLowerCase(),
    actionId: id
  };
}

function getGrantSpec(idOrActionId) {
  if (typeof idOrActionId !== 'string' || !idOrActionId) { return null; }
  if (Object.prototype.hasOwnProperty.call(SIGNED_GRANT_CATALOG, idOrActionId)) {
    return SIGNED_GRANT_CATALOG[idOrActionId];
  }
  return parseGrantActionId(idOrActionId)?.spec || null;
}

function isSignedGrantId(idOrActionId) {
  return getGrantSpec(idOrActionId) !== null;
}

function evaluateGrantForCharacter(spec, character, { expectedVersion = null, stage = 'approval' } = {}) {
  const fail = (approvalCode, reason) => ({
    ok: false,
    code: stage === 'commit' ? 'grant_eligibility_changed' : approvalCode,
    reason
  });
  if (!spec || spec.signed !== true) {
    return fail('grant_not_eligible', 'This ability grant is not signed for automated execution.');
  }
  if (!character || typeof character !== 'object') {
    return fail('grant_not_eligible', 'Character data is unavailable to verify grant eligibility.');
  }
  const classId = normalizeClassId(character.class);
  if (!classId) {
    return fail('grant_not_eligible', `${spec.name} requires a valid bound character class.`);
  }

  if (spec.grantKind === 'talent') {
    if (classId !== spec.classId) {
      return fail('grant_not_eligible', `${spec.name} belongs to ${spec.classId}, not ${character.class || 'this character'}.`);
    }
    const talents = character.talents && typeof character.talents === 'object' ? character.talents : {};
    const rank = talents[spec.talentId];
    if (!Number.isSafeInteger(rank) || rank < 1 || rank > spec.maxRanks) {
      return fail('grant_not_eligible', `${spec.name} is not currently learned on this character.`);
    }
    if (Array.isArray(spec.requires) && spec.requires.length > 0) {
      for (const reqId of spec.requires) {
        const reqRank = talents[reqId];
        if (!Number.isSafeInteger(reqRank) || reqRank < 1) {
          return fail('grant_not_eligible', `${spec.name} requires ${reqId} to remain learned.`);
        }
      }
    }
    const rankSpec = spec.ranks?.[rank];
    if (!rankSpec) {
      return fail('grant_rank_unsupported', `${spec.name} Rank ${rank} is outside the signed grant configuration.`);
    }
    if (rankSpec.unsupportedRankReason) {
      return fail('grant_rank_unsupported', rankSpec.unsupportedRankReason);
    }
    if (expectedVersion !== null && expectedVersion !== rank) {
      return fail('grant_rank_mismatch', `${spec.name} is currently Rank ${rank} on this character, not Rank ${expectedVersion}.`);
    }
    return { ok: true, rank, classId, spec, rankSpec };
  }

  if (spec.grantKind === 'heritage') {
    const ancestry = character.ancestry;
    if (ancestry !== null && ancestry !== undefined) {
      if (typeof ancestry !== 'object' || Array.isArray(ancestry) || ancestry.heritageId !== spec.heritageId) {
        return fail('grant_not_eligible', `${spec.name} belongs to heritage ${spec.heritageId}, not this character's ancestry.`);
      }
      if (ancestry.picks?.[spec.rowId] !== spec.grantId) {
        return fail('grant_not_eligible', `${spec.name} is not selected in this character's ${spec.rowId} ancestry row.`);
      }
    } else {
      const subrace = String(character.subrace || '').trim().toLowerCase();
      if (!spec.legacyEligible || subrace !== spec.heritageId) {
        return fail('grant_not_eligible', `${spec.name} is not granted to this character's current heritage selection.`);
      }
    }
    if (expectedVersion !== null && expectedVersion !== 1) {
      return fail('grant_rank_mismatch', `${spec.name} version mismatch.`);
    }
    const rankSpec = spec.ranks?.[1];
    if (!rankSpec || rankSpec.unsupportedRankReason) {
      return fail('grant_rank_unsupported', rankSpec?.unsupportedRankReason || `${spec.name} is not executable.`);
    }
    return { ok: true, rank: 1, classId, spec, rankSpec };
  }

  return fail('grant_not_eligible', 'Unsupported grant kind.');
}

function compileGrantEntry(spec, { roomId, classId, rank = 1 } = {}) {
  const effectiveRoomId = (typeof roomId === 'string' && roomId.trim()) ? roomId.trim() : 'local-room';
  const effectiveClassId = normalizeClassId(classId) || spec.classId || 'arcanoneer';
  const rankSpec = spec.ranks?.[rank];
  if (!rankSpec || rankSpec.unsupportedRankReason) {
    return null;
  }

  const base = {
    schemaVersion: rankSpec.schemaVersion,
    ...(rankSpec.capability !== CAPABILITY ? { capability: rankSpec.capability } : {}),
    scope: { roomId: effectiveRoomId },
    definitionId: spec.definitionId,
    definitionVersion: rank,
    name: spec.name,
    description: spec.description,
    binding: { rulesetId: RULESET_ID, rulesetVersion: RULESET_VERSION, classId: effectiveClassId },
    spellType: 'ACTION',
    castTimeType: 'IMMEDIATE',
    targeting: clone(rankSpec.targeting),
    resourceCost: clone(rankSpec.resourceCost)
  };

  let canonicalDefinition;
  let definitionHash;
  let compilerVersion;
  let descriptor;

  if (rankSpec.capability === CAPABILITY) {
    canonicalDefinition = Object.assign({}, base, { effect: clone(rankSpec.effect) });
    definitionHash = sha256Hex(IMMEDIATE_V1_HASH_PREFIX + canonical(canonicalDefinition));
    compilerVersion = IMMEDIATE_V1_COMPILER;
    const parsed = readFormula(rankSpec.effect.formula);
    const definitionRef = {
      roomId: effectiveRoomId,
      definitionId: spec.definitionId,
      definitionVersion: rank,
      definitionHash
    };
    descriptor = {
      schemaVersion: 1,
      capabilityId: CAPABILITY,
      compilerVersion,
      definitionRef,
      binding: clone(canonicalDefinition.binding),
      price: { ap: rankSpec.resourceCost.actionPoints, mana: rankSpec.resourceCost.mana },
      targeting: clone(rankSpec.targeting),
      effect: {
        kind: rankSpec.effect.kind,
        dice: parsed.dice,
        constant: parsed.constant,
        damageTypes: rankSpec.effect.kind === 'damage' ? [...rankSpec.effect.damageTypes] : []
      },
      executionEnabled: false
    };
  } else if (rankSpec.capability === FORMULA_CAPABILITY) {
    canonicalDefinition = Object.assign(
      {},
      base,
      { effect: clone(rankSpec.effect) },
      rankSpec.classPayment ? { classPayment: clone(rankSpec.classPayment) } : {},
      rankSpec.targetRoute ? { targetRoute: rankSpec.targetRoute } : {}
    );
    definitionHash = sha256Hex(FORMULA_V2_HASH_PREFIX + canonical(canonicalDefinition));
    const extended = Boolean(rankSpec.classPayment || rankSpec.targetRoute);
    compilerVersion = extended ? FORMULA_PAYMENT_COMPILER : FORMULA_COMPILER;
    const stats = Object.fromEntries(['strength', 'agility', 'constitution', 'intelligence', 'spirit', 'charisma'].map((n) => [n, 10]));
    const reading = readScaledFormula(rankSpec.effect.formula, stats);
    const definitionRef = {
      roomId: effectiveRoomId,
      definitionId: spec.definitionId,
      definitionVersion: rank,
      definitionHash
    };
    descriptor = {
      schemaVersion: 4,
      capabilityId: FORMULA_CAPABILITY,
      compilerVersion,
      definitionRef,
      binding: clone(canonicalDefinition.binding),
      price: { ap: rankSpec.resourceCost.actionPoints, mana: rankSpec.resourceCost.mana },
      targeting: clone(rankSpec.targeting),
      effect: Object.assign(
        {},
        clone(rankSpec.effect),
        {
          dice: reading.dice,
          attributes: formulaAttributes(rankSpec.effect.formula)
        }
      ),
      ...(rankSpec.classPayment ? { classPayment: clone(rankSpec.classPayment) } : {}),
      ...(rankSpec.targetRoute ? { targetRoute: rankSpec.targetRoute } : {}),
      executionEnabled: false
    };
  } else if (rankSpec.capability === EFFECT_CAPABILITY) {
    canonicalDefinition = Object.assign({}, base, {
      effects: clone(rankSpec.effects),
      timing: clone(rankSpec.timing)
    });
    definitionHash = sha256Hex(EFFECT_V1_HASH_PREFIX + canonical(canonicalDefinition));
    compilerVersion = EFFECT_V1_COMPILER;
    const definitionRef = {
      roomId: effectiveRoomId,
      definitionId: spec.definitionId,
      definitionVersion: rank,
      definitionHash
    };
    descriptor = {
      schemaVersion: 3,
      capabilityId: EFFECT_CAPABILITY,
      compilerVersion,
      definitionRef,
      binding: clone(canonicalDefinition.binding),
      price: { ap: rankSpec.resourceCost.actionPoints, mana: rankSpec.resourceCost.mana },
      targeting: clone(rankSpec.targeting),
      effects: clone(rankSpec.effects),
      timing: clone(rankSpec.timing),
      executionEnabled: false
    };
  } else {
    return null;
  }

  return {
    definitionRef: descriptor.definitionRef,
    canonicalDefinition,
    compilerVersion,
    descriptor,
    revoked: false,
    creatureOnly: false,
    grantSource: {
      kind: spec.grantKind,
      grantId: spec.grantId,
      rank,
      approvalRef: spec.approvalRef,
      ...(spec.talentId ? { talentId: spec.talentId } : {}),
      ...(spec.heritageId ? { heritageId: spec.heritageId, rowId: spec.rowId } : {})
    }
  };
}

function resolveGrantEntryForCharacter(idOrActionId, { roomId, character, stage = 'approval' } = {}) {
  const parsed = parseGrantActionId(idOrActionId);
  const spec = parsed ? parsed.spec : getGrantSpec(idOrActionId);
  if (!spec) {
    return { ok: false, code: 'grant_not_eligible', reason: 'Unknown signed ability grant.' };
  }
  const evaluation = evaluateGrantForCharacter(spec, character, {
    expectedVersion: parsed ? parsed.definitionVersion : null,
    stage
  });
  if (!evaluation.ok) {
    return evaluation;
  }
  const entry = compileGrantEntry(spec, {
    roomId,
    classId: evaluation.classId,
    rank: evaluation.rank
  });
  if (!entry) {
    return {
      ok: false,
      code: stage === 'commit' ? 'grant_eligibility_changed' : 'grant_rank_unsupported',
      reason: `${spec.name} could not be compiled for automated execution.`
    };
  }
  if (parsed && actionId(entry.definitionRef) !== idOrActionId) {
    return {
      ok: false,
      code: stage === 'commit' ? 'grant_eligibility_changed' : 'authored_approval_mismatch',
      reason: `${spec.name} definition hash no longer matches the character's current room or learned state.`
    };
  }
  return { ok: true, entry, rank: evaluation.rank, classId: evaluation.classId, spec };
}

module.exports = {
  APPROVAL_REF,
  SIGNED_GRANT_CATALOG,
  listSignedGrants,
  normalizeClassId,
  parseGrantActionId,
  getGrantSpec,
  isSignedGrantId,
  evaluateGrantForCharacter,
  compileGrantEntry,
  resolveGrantEntryForCharacter
};
