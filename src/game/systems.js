import {
  AI_INTERVAL_HOURS,
  AUTOSAVE_HOURS,
  HUMAN_PLAYER_ID,
  PRODUCTION_CYCLE_HOURS,
  TECHS
} from "../core/config.js";
import { makeMessage, showToast } from "../core/feedback.js";
import {
  areAllied,
  canTravelDirect,
  canUpgradeStar,
  carrierCost,
  computePlayerStats,
  computePower,
  countCarriersDockedAt,
  createWaypoint,
  defaultWaypointOrder,
  dockedCarrierShipsAtStar,
  dockedCarriersAtStar,
  gateCost,
  getCarrier,
  getPlayer,
  getStar,
  normalizeWaypointOrder,
  getWaypointStarId,
  isHostile,
  ownedStarsFor,
  researchCost,
  saveGame,
  upgradeCost
} from "./model.js";
import {
  claimNeutralStar,
  createCarrierAtStar,
  destroyCarrier,
  launchCarrierIfPossible,
  pushBulletin,
  setSymmetricRelation
} from "./actions.js";
import {
  distanceBetweenStars,
  isValidTechId,
  randomFromState,
  titleCase
} from "../core/utils.js";

const CYCLE_BULLETIN_LINES = [
  "Cycle desk: analysts confirm that pointing at the starmap still counts as strategy.",
  "Market watch: warp gate contractors insist this cycle is absolutely normal.",
  "Public service update: admirals are reminded not to park carriers inside diplomatic incidents.",
  "Cycle gossip: several empires deny rumours that their science budget is just vibes.",
  "Dispatch: a neutral world has once again reported being strategically adjacent to everything.",
  "Comms satire hour: every empire claims to be winning the fog of war.",
  "Economic review: accountants celebrate another profitable day in orbital paperwork.",
  "Culture beat: citizens rate the current galactic tension as spicy but manageable."
];

export function advanceGameHour(state) {
  state.clockHours += 1;
  state.productionCountdown = PRODUCTION_CYCLE_HOURS - (state.clockHours % PRODUCTION_CYCLE_HOURS);
  if (state.productionCountdown === 0) {
    state.productionCountdown = PRODUCTION_CYCLE_HOURS;
  }

  advanceCarriers(state);
  resolveAllBattles(state);
  resumeInterruptedCarrierRoutes(state);
  launchQueuedCarriers(state);
  resolveResearchTick(state);
  resolveShipProductionTick(state);

  if (state.clockHours % PRODUCTION_CYCLE_HOURS === 0) {
    resolveBankingCycle(state);
  }
  if (state.clockHours % AI_INTERVAL_HOURS === 0) {
    runAiTurn(state);
  }
  if (state.clockHours % AUTOSAVE_HOURS === 0) {
    saveGame(state, false);
  }
}

export function evaluateVictory(state) {
  const alive = [];
  for (let index = 0; index < state.players.length; index += 1) {
    const player = state.players[index];
    const wasDefeated = !!player.defeated;
    player.defeated = ownedStarsFor(state, player.id).length === 0;
    if (player.defeated && !wasDefeated) {
      pushBulletin(state, player.name + " has been removed from the galactic board.", null, "news");
    }
    if (!player.defeated) {
      alive.push(player.id);
    }
  }
  if (alive.length <= 1) {
    state.paused = true;
    state.running = false;
    if (alive.length) {
      const summary = getPlayer(state, alive[0]).name + " now controls Orion's Reach.";
      state.messages.unshift(makeMessage(state.clockHours, summary));
      pushBulletin(state, summary, null, "news");
      if (getPlayer(state, alive[0]).isHuman) {
        showToast("Victory achieved.");
      }
    } else {
      const summary = "All empires have fallen.";
      state.messages.unshift(makeMessage(state.clockHours, summary));
      pushBulletin(state, summary, null, "news");
    }
  }
}

function advanceCarriers(state) {
  const arrivalsByStar = {};

  for (let index = state.carriers.length - 1; index >= 0; index -= 1) {
    const carrier = state.carriers[index];
    if (!carrier.transit) {
      continue;
    }
    carrier.transit.hoursRemaining -= 1;
    if (carrier.transit.hoursRemaining <= 0) {
      if (!arrivalsByStar[carrier.transit.toStarId]) {
        arrivalsByStar[carrier.transit.toStarId] = [];
      }
      arrivalsByStar[carrier.transit.toStarId].push(carrier);
    }
  }

  Object.keys(arrivalsByStar).forEach((starId) => {
    const star = getStar(state, Number(starId));
    const arrivals = arrivalsByStar[starId].slice();
    if (star.ownerId === null && star.ships <= 0 && dockedCarriersAtStar(state, star.id).length === 0) {
      arrivals.sort((first, second) => first.transit.finalTickDistance - second.transit.finalTickDistance);
    }
    arrivals.forEach((carrier) => {
      arriveCarrier(state, carrier);
    });
    if (!starHasCombat(state, star)) {
      arrivals.forEach((carrier) => {
        if (carrier.dockedStarId === star.id && carrier.route.length && star.ownerId === carrier.ownerId) {
          launchCarrierIfPossible(state, carrier);
        }
      });
    } else {
      arrivals.forEach((carrier) => {
        if (carrier.dockedStarId === star.id && carrier.route.length) {
          carrier.resumeRouteAfterCombat = true;
        }
      });
    }
  });
}

function arriveCarrier(state, carrier) {
  const transit = carrier.transit;
  const destination = getStar(state, transit.toStarId);
  const arrivalOrder = normalizeWaypointOrder(transit.order);
  carrier.transit = null;
  carrier.dockedStarId = destination.id;

  if (destination.ownerId === null && destination.ships <= 0 && dockedCarriersAtStar(state, destination.id).length === 1) {
    claimNeutralStar(state, destination, carrier.ownerId);
  }

  state.messages.unshift(makeMessage(state.clockHours, carrier.name + " arrived at " + destination.name + "."));

  if (destination.ownerId === carrier.ownerId || areAllied(state, carrier.ownerId, destination.ownerId)) {
    if (destination.ownerId === carrier.ownerId) {
      executeCarrierArrivalOrder(state, carrier, destination, arrivalOrder);
    }
  }
}

function executeCarrierArrivalOrder(state, carrier, star, order) {
  let transfer = 0;
  let detail = "";

  if (order.type === "drop_all") {
    transfer = carrier.ships;
    star.ships += transfer;
    carrier.ships = 0;
    detail = "dropped all ships";
  } else if (order.type === "collect_all") {
    transfer = star.ships;
    carrier.ships += transfer;
    star.ships = 0;
    detail = "collected all ships";
  } else if (order.type === "drop_amount") {
    transfer = Math.min(order.amount, carrier.ships);
    star.ships += transfer;
    carrier.ships -= transfer;
    detail = "dropped " + transfer + " ships";
  } else if (order.type === "collect_amount") {
    transfer = Math.min(order.amount, star.ships);
    carrier.ships += transfer;
    star.ships -= transfer;
    detail = "collected " + transfer + " ships";
  } else if (order.type === "garrison") {
    if (star.ships < order.amount) {
      transfer = Math.min(order.amount - star.ships, carrier.ships);
      star.ships += transfer;
      carrier.ships -= transfer;
      detail = "reinforced to a garrison of " + star.ships;
    } else if (star.ships > order.amount) {
      transfer = star.ships - order.amount;
      star.ships -= transfer;
      carrier.ships += transfer;
      detail = "trimmed the garrison to " + star.ships;
    }
  }

  if (detail) {
    state.messages.unshift(makeMessage(state.clockHours, carrier.name + " " + detail + " at " + star.name + "."));
  }
}

export function resolveAllBattles(state) {
  for (let index = 0; index < state.stars.length; index += 1) {
    if (starHasCombat(state, state.stars[index])) {
      resolveBattleAtStar(state, state.stars[index]);
    }
  }
}

function resumeInterruptedCarrierRoutes(state) {
  for (let index = 0; index < state.carriers.length; index += 1) {
    const carrier = state.carriers[index];
    if (!carrier.resumeRouteAfterCombat) {
      continue;
    }
    if (carrier.transit || carrier.dockedStarId === null || !carrier.route.length) {
      if (!carrier.route.length) {
        carrier.resumeRouteAfterCombat = false;
      }
      continue;
    }

    const star = getStar(state, carrier.dockedStarId);
    if (!star) {
      carrier.resumeRouteAfterCombat = false;
      continue;
    }
    if (starHasCombat(state, star)) {
      continue;
    }
    if (star.ownerId !== carrier.ownerId) {
      carrier.resumeRouteAfterCombat = false;
      continue;
    }
    launchCarrierIfPossible(state, carrier);
  }
}

function launchQueuedCarriers(state) {
  for (let index = 0; index < state.carriers.length; index += 1) {
    const carrier = state.carriers[index];
    if (!carrier.launchQueued) {
      continue;
    }
    carrier.launchQueued = false;
    if (carrier.transit || carrier.dockedStarId === null || !carrier.route.length) {
      continue;
    }
    launchCarrierIfPossible(state, carrier);
  }
}

function resolveBattleAtStar(state, star) {
  while (starHasCombat(state, star)) {
    if (star.ownerId === null) {
      const neutralOwners = presentOwnersAtStar(state, star);
      if (neutralOwners.length === 1) {
        claimNeutralStar(state, star, neutralOwners[0]);
        break;
      }
    }

    const defenders = defenderTeamOwners(state, star);
    const attackers = attackerTeamOwners(state, star, defenders);
    let defenderShips = teamShipsAtStar(state, star, defenders);
    let attackerShips = teamShipsAtStar(state, star, attackers);

    if (attackerShips <= 0) {
      break;
    }

    if (defenderShips <= 0) {
      captureStar(state, star, largestOwnerInTeam(state, star, attackers), 0);
      continue;
    }

    const defenderWeapons = bestWeaponsForTeam(state, defenders) + 1;
    const attackerWeapons = bestWeaponsForTeam(state, attackers);
    const battleStartText = "Combat at " + star.name + ": defenders (" + defenderShips + ", W" + defenderWeapons + ") vs attackers (" + attackerShips + ", W" + attackerWeapons + ").";

    while (defenderShips > 0 && attackerShips > 0) {
      applyDamageToTeam(state, star, attackers, defenderWeapons);
      attackerShips = teamShipsAtStar(state, star, attackers);
      if (attackerShips <= 0) {
        break;
      }
      applyDamageToTeam(state, star, defenders, attackerWeapons);
      defenderShips = teamShipsAtStar(state, star, defenders);
    }

    if (teamShipsAtStar(state, star, attackers) > 0) {
      const newOwner = largestOwnerInTeam(state, star, attackers);
      captureStar(state, star, newOwner, 0);
      state.messages.unshift(makeMessage(state.clockHours, battleStartText + " Attackers won."));
    } else {
      state.messages.unshift(makeMessage(state.clockHours, battleStartText + " Defenders won."));
      break;
    }
  }
}

export function starHasCombat(state, star) {
  if (star.ownerId === null) {
    return presentOwnersAtStar(state, star).length > 1;
  }
  const defenders = defenderTeamOwners(state, star);
  const attackers = attackerTeamOwners(state, star, defenders);
  return attackers.length > 0 && teamShipsAtStar(state, star, attackers) > 0;
}

export function describeStarConflict(state, star) {
  if (!starHasCombat(state, star)) {
    return "None";
  }
  const defenders = defenderTeamOwners(state, star);
  const attackers = attackerTeamOwners(state, star, defenders);
  return defenders.length + " vs " + attackers.length;
}

function presentOwnersAtStar(state, star) {
  const owners = {};
  if (star.ownerId !== null && star.ships > 0) {
    owners[star.ownerId] = true;
  }
  dockedCarriersAtStar(state, star.id).forEach((carrier) => {
    if (carrier.ships > 0) {
      owners[carrier.ownerId] = true;
    }
  });
  return Object.keys(owners).map(Number);
}

function defenderTeamOwners(state, star) {
  const owners = presentOwnersAtStar(state, star);
  if (star.ownerId === null) {
    return [];
  }
  return owners.filter((ownerId) => ownerId === star.ownerId || areAllied(state, ownerId, star.ownerId));
}

function attackerTeamOwners(state, star, defenders) {
  const defenderSet = {};
  defenders.forEach((ownerId) => {
    defenderSet[ownerId] = true;
  });
  return presentOwnersAtStar(state, star).filter((ownerId) => !defenderSet[ownerId]);
}

function teamShipsAtStar(state, star, ownerIds) {
  return ownerIds.reduce((sum, ownerId) => sum + shipsForOwnerAtStar(state, star, ownerId), 0);
}

function shipsForOwnerAtStar(state, star, ownerId) {
  let total = 0;
  if (star.ownerId === ownerId) {
    total += star.ships;
  }
  total += dockedCarrierShipsAtStar(state, star.id, ownerId);
  return total;
}

function bestWeaponsForTeam(state, ownerIds) {
  return ownerIds.reduce((best, ownerId) => Math.max(best, getPlayer(state, ownerId).tech.weapons), 0);
}

function largestOwnerInTeam(state, star, ownerIds) {
  let bestOwner = ownerIds[0];
  let bestShips = -1;
  ownerIds.forEach((ownerId) => {
    const ships = shipsForOwnerAtStar(state, star, ownerId);
    if (ships > bestShips) {
      bestOwner = ownerId;
      bestShips = ships;
    }
  });
  return bestOwner;
}

function applyDamageToTeam(state, star, ownerIds, damage) {
  let entities = teamEntitiesAtStar(state, star, ownerIds);
  let index = 0;
  while (damage > 0 && entities.length > 0) {
    const entity = entities[index % entities.length];
    applyDamageToEntity(state, star, entity, 1);
    damage -= 1;
    entities = entities.filter((candidate) => entityShipCount(state, star, candidate) > 0);
    index += 1;
  }
}

function teamEntitiesAtStar(state, star, ownerIds) {
  const ownerSet = {};
  ownerIds.forEach((ownerId) => {
    ownerSet[ownerId] = true;
  });

  const entities = [];
  if (star.ownerId !== null && ownerSet[star.ownerId] && star.ships > 0) {
    entities.push({ type: "star" });
  }
  dockedCarriersAtStar(state, star.id).forEach((carrier) => {
    if (ownerSet[carrier.ownerId] && carrier.ships > 0) {
      entities.push({ type: "carrier", id: carrier.id });
    }
  });
  return entities;
}

function entityShipCount(state, star, entity) {
  if (entity.type === "star") {
    return star.ships;
  }
  const carrier = getCarrier(state, entity.id);
  return carrier ? carrier.ships : 0;
}

function applyDamageToEntity(state, star, entity, damage) {
  if (entity.type === "star") {
    star.ships = Math.max(0, star.ships - damage);
    return;
  }
  const carrier = getCarrier(state, entity.id);
  if (!carrier) {
    return;
  }
  carrier.ships = Math.max(0, carrier.ships - damage);
  if (carrier.ships <= 0) {
    destroyCarrier(state, carrier.id, carrier.name + " was destroyed at " + star.name + ".");
  }
}

function captureStar(state, star, ownerId, survivingShips) {
  const previousOwner = star.ownerId;
  clearDockedCarriersForOwner(state, star.id, previousOwner);
  if (previousOwner !== null && previousOwner !== ownerId) {
    const salvage = star.economy * 10;
    getPlayer(state, ownerId).credits += salvage;
    star.economy = 0;
    adjustTrust(state, previousOwner, ownerId, -0.16);
    if (salvage > 0) {
      state.messages.unshift(makeMessage(state.clockHours, getPlayer(state, ownerId).name + " salvaged " + salvage + " credits from " + star.name + "."));
    }
  }
  star.ownerId = ownerId;
  star.shipProgress = 0;
  star.ships = Math.max(0, survivingShips);
  star.invaderOwnerId = null;
  star.invaderShips = 0;
  state.messages.unshift(makeMessage(state.clockHours, getPlayer(state, ownerId).name + " captured " + star.name + "."));
}

function clearDockedCarriersForOwner(state, starId, ownerId) {
  if (ownerId === null || ownerId === undefined) {
    return;
  }
  dockedCarriersAtStar(state, starId, ownerId).slice().forEach((carrier) => {
    destroyCarrier(state, carrier.id, carrier.name + " was lost when " + getStar(state, starId).name + " fell.");
  });
}

function resolveShipProductionTick(state) {
  for (let index = 0; index < state.players.length; index += 1) {
    const player = state.players[index];
    if (player.defeated) {
      continue;
    }
    const stars = ownedStarsFor(state, player.id);
    for (let starIndex = 0; starIndex < stars.length; starIndex += 1) {
      const star = stars[starIndex];
      if (star.industry <= 0) {
        continue;
      }
      star.shipProgress = (star.shipProgress || 0) + shipsProducedPerTick(player, { industry: star.industry });
      const completedShips = Math.floor(star.shipProgress);
      if (completedShips > 0) {
        star.shipProgress -= completedShips;
        star.ships += completedShips;
      }
    }
  }
}

function resolveBankingCycle(state) {
  for (let index = 0; index < state.players.length; index += 1) {
    const player = state.players[index];
    if (player.defeated) {
      continue;
    }
    const stars = ownedStarsFor(state, player.id);
    if (!stars.length) {
      continue;
    }
    let economy = 0;
    for (let starIndex = 0; starIndex < stars.length; starIndex += 1) {
      economy += stars[starIndex].economy;
    }
    player.credits += economy * (6 + player.tech.banking * 2);
  }
  state.messages.unshift(makeMessage(state.clockHours, "Economic cycle resolved across the galaxy."));
  pushBulletin(state, cycleBulletinText(state), null, "news");
}

function cycleBulletinText(state) {
  const cycleIndex = Math.max(0, Math.floor(state.clockHours / PRODUCTION_CYCLE_HOURS));
  return CYCLE_BULLETIN_LINES[(cycleIndex + Math.abs(Math.floor(state.seed || 0))) % CYCLE_BULLETIN_LINES.length];
}

function resolveResearchTick(state) {
  for (let index = 0; index < state.players.length; index += 1) {
    const player = state.players[index];
    if (player.defeated) {
      continue;
    }
    const stats = computePlayerStats(state, player.id);
    if (!stats.stars) {
      continue;
    }
    grantResearch(state, player, researchProducedPerTick(player, stats));
  }
}

export function grantResearch(state, player, amount) {
  if (amount <= 0) {
    return;
  }
  player.researchProgress += amount;
  while (true) {
    const focus = player.researchFocus;
    const cost = researchCost(player.tech[focus]);
    if (player.researchProgress < cost) {
      break;
    }
    player.researchProgress -= cost;
    player.tech[focus] += 1;
    state.messages.unshift(makeMessage(state.clockHours, player.name + " advanced " + titleCase(focus) + " to level " + player.tech[focus] + "."));
    if (player.isHuman) {
      showToast(titleCase(focus) + " upgraded to level " + player.tech[focus] + ".");
    }
    if (player.queuedResearchFocus && player.queuedResearchFocus !== focus) {
      state.messages.unshift(makeMessage(state.clockHours, player.name + " shifted research to " + titleCase(player.queuedResearchFocus) + "."));
      if (player.isHuman) {
        showToast("Research shifted to " + titleCase(player.queuedResearchFocus) + ".");
      }
      player.researchFocus = player.queuedResearchFocus;
      player.queuedResearchFocus = null;
    }
  }
}

export function setResearchFocus(player, techId) {
  if (!isValidTechId(techId)) {
    return;
  }
  player.researchFocus = techId;
  if (player.queuedResearchFocus === techId) {
    player.queuedResearchFocus = null;
  }
}

export function queueResearchFocus(player, techId) {
  if (!isValidTechId(techId) || techId === player.researchFocus) {
    return;
  }
  player.queuedResearchFocus = techId;
}

export function clearResearchQueue(player, techId) {
  if (!techId || player.queuedResearchFocus === techId) {
    player.queuedResearchFocus = null;
  }
}

export function shipsProducedPerCycle(player, stats) {
  return stats.industry * (2 + player.tech.manufacturing);
}

export function shipsProducedPerTick(player, stats) {
  return shipsProducedPerCycle(player, stats) / PRODUCTION_CYCLE_HOURS;
}

export function researchProducedPerCycle(playerOrState, statsOrPlayer, maybeStats) {
  const state = maybeStats ? playerOrState : null;
  const player = maybeStats ? statsOrPlayer : playerOrState;
  const stats = maybeStats ? maybeStats : statsOrPlayer;
  const experimentationEnabled = !state || !state.config || !state.config.settings || state.config.settings.experimentationEnabled !== false;
  const experimentationBonus = experimentationEnabled ? player.tech.experimentation : 0;
  return stats.science * (2 + experimentationBonus);
}

export function researchProducedPerTick(playerOrState, statsOrPlayer, maybeStats) {
  return researchProducedPerCycle(playerOrState, statsOrPlayer, maybeStats) / PRODUCTION_CYCLE_HOURS;
}

function runAiTurn(state) {
  for (let index = 0; index < state.players.length; index += 1) {
    const ai = state.players[index];
    if (ai.isHuman || ai.defeated) {
      continue;
    }
    chooseAiResearch(ai);
    aiDiplomacy(state, ai);
    aiSpend(state, ai);
    aiMoveCarriers(state, ai);
  }
}

function chooseAiResearch(player) {
  let lowest = TECHS[0].id;
  for (let index = 1; index < TECHS.length; index += 1) {
    if (player.tech[TECHS[index].id] < player.tech[lowest]) {
      lowest = TECHS[index].id;
    }
  }
  player.researchFocus = lowest;
  player.queuedResearchFocus = null;
}

function aiDiplomacy(state, ai) {
  const aiPower = computePower(state, ai.id);
  for (let index = 0; index < state.players.length; index += 1) {
    if (index === ai.id || state.players[index].defeated) {
      continue;
    }
    const relation = ai.relations[index];
    const otherPower = computePower(state, index);
    if (relation === "war" && aiPower < otherPower * 0.8 && randomFromState(state) > 0.6) {
      setSymmetricRelation(state, ai.id, index, "truce");
    } else if (relation === "neutral" && aiPower > otherPower * 1.15 && randomFromState(state) > 0.7) {
      setSymmetricRelation(state, ai.id, index, "war");
    } else if (relation === "neutral" && aiPower < otherPower * 0.7 && randomFromState(state) > 0.76) {
      setSymmetricRelation(state, ai.id, index, "alliance");
    }
  }
}

function aiSpend(state, ai) {
  const stars = ownedStarsFor(state, ai.id).slice().sort((first, second) => {
    return (first.ships + first.industry * 2) - (second.ships + second.industry * 2);
  });

  for (let index = 0; index < stars.length; index += 1) {
    const star = stars[index];
    if (ai.credits >= gateCost(ai) && !star.gate && star.industry >= 2 && randomFromState(state) > 0.64) {
      ai.credits -= gateCost(ai);
      star.gate = true;
    }
    if (canUpgradeStar(ai, star, "industry") && ai.credits >= upgradeCost(star, "industry", ai)) {
      ai.credits -= upgradeCost(star, "industry", ai);
      star.industry += 1;
    } else if (canUpgradeStar(ai, star, "economy") && ai.credits >= upgradeCost(star, "economy", ai)) {
      ai.credits -= upgradeCost(star, "economy", ai);
      star.economy += 1;
    } else if (canUpgradeStar(ai, star, "science") && ai.credits >= upgradeCost(star, "science", ai)) {
      ai.credits -= upgradeCost(star, "science", ai);
      star.science += 1;
    }
    if (ai.credits >= carrierCost() && countCarriersDockedAt(state, star.id, ai.id) < 1 && randomFromState(state) > 0.62) {
      ai.credits -= carrierCost();
      createCarrierAtStar(state, ai.id, star.id);
    }
  }
}

function aiMoveCarriers(state, ai) {
  const carriers = state.carriers.filter((carrier) => carrier.ownerId === ai.id);
  for (let index = 0; index < carriers.length; index += 1) {
    const carrier = carriers[index];
    if (carrier.transit || carrier.route.length) {
      continue;
    }
    const docked = carrier.dockedStarId !== null ? getStar(state, carrier.dockedStarId) : null;
    if (!docked || docked.ownerId !== ai.id) {
      continue;
    }
    if (carrier.ships < 10 && docked.ships > 10) {
      const drawn = Math.min(docked.ships - 5, 10 - carrier.ships);
      if (drawn > 0) {
        docked.ships -= drawn;
        carrier.ships += drawn;
      }
    }
    if (carrier.ships <= 0) {
      continue;
    }
    const target = chooseAiTarget(state, ai.id, docked.id);
    if (target) {
      carrier.route.push(createWaypoint(target.id, defaultWaypointOrder()));
      launchCarrierIfPossible(state, carrier);
    }
  }
}

function chooseAiTarget(state, aiId, originId) {
  const origin = getStar(state, originId);
  let best = null;
  let bestScore = -Infinity;

  for (let index = 0; index < state.stars.length; index += 1) {
    const target = state.stars[index];
    if (target.id === origin.id || !canTravelDirect(state, aiId, origin.id, target.id)) {
      continue;
    }
    let score = 0;
    if (target.ownerId === null) {
      score += 24 + target.naturalResources * 0.7 - target.ships * 1.5;
    } else if (target.ownerId !== aiId && isHostile(state, aiId, target.ownerId)) {
      score += 14 + target.naturalResources * 0.45 + target.industry * 3 + target.economy * 2 - target.ships * 1.2;
    } else {
      score += 4 - target.ships * 0.4;
    }
    score -= distanceBetweenStars(origin, target) * 0.005;
    if (score > bestScore) {
      bestScore = score;
      best = target;
    }
  }
  return bestScore > 4 ? best : null;
}

function adjustTrust(state, firstId, secondId, delta) {
  state.players[firstId].trust[secondId] = Math.max(0, Math.min(1, state.players[firstId].trust[secondId] + delta));
  state.players[secondId].trust[firstId] = Math.max(0, Math.min(1, state.players[secondId].trust[firstId] + delta * 0.72));
}
