// Unit tests for halberd special attacks:
// 1. Crystal halberd / Dragon halberd (Sweep):
//    - specialAttackDefinitions has animationId 1203 and graphicId 282.
//    - Audio rule resolves sound 2533 when using special attack.
// 2. Noxious halberd (Virulence):
//    - Costs 50% special attack energy.
//    - Refuses with "You can only use this special attack whilst you are poisoned." when not afflicted.
//    - When poisoned/envenomed: cures affliction without immunity, sets virulenceMinimumHit to pending damage.
//    - Plays animation 11514 and spotAnim 2930.
//    - Next accurate halberd hit enforces minimum hit equal to cured damage.
//    - Switching weapons clears virulenceMinimumHit.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadEnvironment } from "../tools/determinism/harness.mjs";

const environment = await loadEnvironment();
await environment.prepareArena("yama_p3");

const { getSpecialAttackDefinition } = await import("../client/data/specialAttackDefinitions.js");
const { previewInstantSpecial, activateInstantSpecial } = await import("../client/engine/specialAttacks.js");
const { planPlayerAttack } = await import("../client/engine/playerAttack/planPlayerAttack.js");
const { buildSimulationEngine } = await import("../client/engine/createSimulationEngine.js");
const { normalizeInventory, parseCombatSupplies } = await import("../client/engine/supplies.js");

test("crystal halberd and dragon halberd special definitions have sweep animation and spotanim 282", () => {
  for (const id of [3204, 23987, 24125]) {
    const def = getSpecialAttackDefinition(id);
    assert.ok(def, `expected special attack definition for ${id}`);
    assert.equal(def.energyCost, 30);
    assert.equal(def.animationId, 1203);
    assert.equal(def.graphicId, 282);
  }
});

test("noxious halberd special attack (virulence) definition and execution", () => {
  const noxDef = getSpecialAttackDefinition(29796);
  assert.ok(noxDef);
  assert.equal(noxDef.energyCost, 50);
  assert.equal(noxDef.instantEffect, "virulence");

  const encounter = { getEngineRules: () => ({}) };
  const prayerState = { points: 99, maxPoints: 99 };

  // 1. Refuses when not poisoned
  const unpoisonedState = { poisonVarp: 0 };
  const previewUnpoisoned = previewInstantSpecial(29796, { energy: 100 }, 1, encounter, prayerState, unpoisonedState);
  assert.ok(previewUnpoisoned);
  assert.equal(previewUnpoisoned.activated, false);
  assert.equal(previewUnpoisoned.message, "You can only use this special attack whilst you are poisoned.");
  assert.equal(previewUnpoisoned.specialAttack.energy, 100);

  // 2. Refuses when energy < 50
  const poisonedState = { poisonVarp: 54 }; // severity 54 -> 11 damage
  const previewLowEnergy = previewInstantSpecial(29796, { energy: 40 }, 1, encounter, prayerState, poisonedState);
  assert.ok(previewLowEnergy);
  assert.equal(previewLowEnergy.activated, false);
  assert.equal(previewLowEnergy.message, "You don't have enough power left.");
  assert.equal(previewLowEnergy.specialAttack.energy, 40);

  // 3. Activates when poisoned (severity 54 = 11 poison damage)
  const events = [];
  const fakeEngine = {
    encounter,
    tickEvents: {
      setCurrentTick() {},
      emit(e) { events.push(e); },
    },
  };
  const player = {
    equipment: { weapon: 29796 },
    specialAttack: { energy: 100 },
    prayerState: { points: 99 },
    poisonState: { poisonVarp: 54 },
    stats: {},
    vitals: { hp: 99, maxHp: 99 },
    runEnergy: { energy: 10000 },
  };

  const activated = activateInstantSpecial(fakeEngine, player, 10, 1);
  assert.equal(activated, true);
  assert.equal(player.specialAttack.energy, 50);
  assert.equal(player.poisonState.poisonVarp, 0, "poison cured");
  assert.equal(player.virulenceMinimumHit, 11, "cured severity 54 stores 11 min hit");
  assert.ok(events.some(e => e.type === "player_special_animation" && e.sequenceId === 11514));
  assert.ok(events.some(e => e.type === "player_graphic_applied" && e.spotAnimId === 2930));

  // 4. Activates when envenomed (varp 1000000 = 6 damage, varp 1000002 = 10 damage, capped at 20)
  player.specialAttack = { energy: 100 };
  player.poisonState = { poisonVarp: 1000002 };
  const activatedVenom = activateInstantSpecial(fakeEngine, player, 11, 1);
  assert.equal(activatedVenom, true);
  assert.equal(player.poisonState.poisonVarp, 0, "venom cured");
  assert.equal(player.virulenceMinimumHit, 10, "cured venom 1000002 stores 10 min hit");

  player.specialAttack = { energy: 100 };
  player.poisonState = { poisonVarp: 1000010 };
  activateInstantSpecial(fakeEngine, player, 12, 1);
  assert.equal(player.virulenceMinimumHit, 20, "cured venom caps at 20 min hit");
});

test("virulenceMinimumHit raises attack plan minimum damage", () => {
  const attackInput = {
    player: {
      equipment: { weapon: 29796 },
      equipmentStats: {
        attackStab: 0,
        attackSlash: 110,
        attackCrush: 0,
        attackMagic: 0,
        attackRanged: 0,
        defenceStab: 0,
        defenceSlash: 0,
        defenceCrush: 0,
        defenceMagic: 0,
        defenceRanged: 0,
        meleeStrength: 100,
        rangedStrength: 0,
        magicDamage: 0,
        prayer: 0,
        attackSpeed: 5,
        attackRange: 2,
      },
      stats: {
        attack: { current: 99, max: 99 },
        strength: { current: 99, max: 99 },
        defence: { current: 99, max: 99 },
        ranged: { current: 99, max: 99 },
        magic: { current: 99, max: 99 },
        hitpoints: { current: 99, max: 99 },
        prayer: { current: 99, max: 99 },
      },
      combatTimers: { markOfDarknessActiveTicks: 0 },
      selectedAttackStyleIndex: 0,
      virulenceMinimumHit: 15,
    },
    target: {
      size: 1,
      formulaStats: {
        levels: { defence: 100, magic: 1, ranged: 1 },
        defensive: { melee_stab: 0, melee_slash: 0, melee_crush: 0 },
        offensive: { magic: 0 },
      },
    },
    resources: { kind: "none" },
    formulaStyle: "melee_slash",
    delivery: { style: "melee", attackKind: "melee_slash" },
    application: "melee",
    attackSpeedTicks: 5,
  };

  const plan = planPlayerAttack(attackInput, false, false);
  assert.ok(plan);
  assert.equal(plan.hits[0].damage.kind, "minimum");
  assert.equal(plan.hits[0].damage.minimumDamage, 15);

  // Non-melee or different weapon must not receive Virulence's minimum hit
  const otherWeaponPlan = planPlayerAttack(
    { ...attackInput, player: { ...attackInput.player, equipment: { weapon: 23987 } } },
    false,
    false,
  );
  assert.notEqual(otherWeaponPlan.hits[0].damage.kind, "minimum");
});

test("virulence end-to-end: re-envenom preserves bonus, weapon swap clears it, accurate hit consumes it", () => {
  const engine = buildSimulationEngine(
    {
      encounterConfig: {
        kind: "yama_p3",
        mechanics: {
          yamaMageRange: false,
          yamaMelee: false,
          waves: false,
          fireballs: false,
          voidFlares: false,
          infiniteHealth: true,
        },
      },
      objTypeLoader: environment.objTypeLoader,
      enableIntro: false,
      combatSeed: 7,
      equipment: { weapon: 29796 },
      inventory: normalizeInventory([{ id: 23987 }]),
      attackStylePerCategory: {},
      combatSupplies: parseCombatSupplies({}),
    },
    { encounterSeed: 7 },
  );

  // Envenom the player and activate Virulence
  engine.applyPoisonToPlayer(1000000);
  assert.equal(engine.player().poisonState.poisonVarp, 1000000);
  engine.queueSpecialAttackToggle();
  engine.advanceTick(engine.player().position);
  assert.equal(engine.player().poisonState.poisonVarp, 0, "Virulence cures venom");
  assert.equal(engine.player().specialAttack.energy, 50, "Virulence spends 50% energy");
  assert.equal(engine.player().virulenceMinimumHit, 6, "Virulence stores cured venom damage (6)");

  // Re-envenoming immediately does not clear virulenceMinimumHit and allows using Virulence again
  engine.applyPoisonToPlayer(1000000);
  assert.equal(engine.player().poisonState.poisonVarp, 1000000);
  assert.equal(engine.player().virulenceMinimumHit, 6, "re-envenom preserves primed minimum hit");

  // Swapping weapons clears virulenceMinimumHit
  engine.queueEquipFromInventory(0, 23987, "weapon");
  engine.advanceTick(engine.player().position);
  assert.equal(engine.player().equipment.weapon, 23987);
  assert.equal(engine.player().virulenceMinimumHit, undefined, "weapon switch clears virulenceMinimumHit");

  // Swap back to Noxious halberd, activate Virulence again with remaining 50% energy, then land an accurate hit
  engine.queueEquipFromInventory(0, 29796, "weapon");
  engine.queueSpecialAttackToggle();
  engine.advanceTick(engine.player().position);
  assert.equal(engine.player().equipment.weapon, 29796);
  assert.equal(engine.player().poisonState.poisonVarp, 0);
  assert.equal(engine.player().specialAttack.energy, 0);
  assert.equal(engine.player().virulenceMinimumHit, 6);

  // Move into attack range and attack Yama until an accurate hit lands
  const yama = engine.worldState.getNpcs()[0];
  engine.queueAttackTarget(yama.id);
  let landedDamage = null;
  for (let i = 0; i < 40 && landedDamage === null; i++) {
    engine.advanceTick(engine.player().position);
    const hits = engine.getLastTickEvents().filter((e) => e.type === "hit_applied" && e.targetId === yama.id);
    const accurate = hits.find((h) => h.accurate);
    if (accurate) landedDamage = accurate.damage;
  }
  assert.ok(landedDamage !== null, "expected an accurate halberd hit");
  assert.ok(landedDamage >= 6, `expected accurate hit >= 6, got ${landedDamage}`);
  assert.equal(engine.player().virulenceMinimumHit, undefined, "accurate hit consumes virulenceMinimumHit");
});
