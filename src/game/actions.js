import { app } from "../core/app-context.js";
import { HUMAN_PLAYER_ID, RELATIONS } from "../core/config.js";
import { makeMessage, showToast } from "../core/feedback.js";
import {
  canTravelDirect,
  carrierCost,
  gateCost,
  getCarrier,
  getPlayer,
  getRouteOrderDraft,
  ownedStarsFor,
  getStar,
  getWaypointOrder,
  getWaypointStarId,
  upgradeCost,
  canUpgradeStar,
  createWaypoint,
  computePower,
  travelHours
} from "./model.js";
import { clamp, distanceBetweenStars, titleCase } from "../core/utils.js";

export function upgradeSelectedStar(state, starId, field) {
  const star = getStar(state, starId);
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const cost = upgradeCost(star, field, human);
  if (!canUpgradeStar(human, star, field)) {
    showToast("You can only upgrade stars you own.");
    return;
  }
  if (human.credits < cost) {
    showToast("Insufficient credits.");
    return;
  }
  human.credits -= cost;
  star[field] += 1;
  state.messages.unshift(makeMessage(state.clockHours, star.name + " upgraded " + titleCase(field) + " to " + star[field] + "."));
}

export function batchUpgradeEmpire(state, field, budget) {
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const stars = ownedStarsFor(state, HUMAN_PLAYER_ID);
  if (!stars.length) {
    showToast("You do not control any stars.");
    return;
  }

  const spendCap = Math.max(0, Math.min(human.credits, Math.floor(Number(budget) || 0)));
  if (spendCap <= 0) {
    showToast("Enter a batch-upgrade budget above zero.");
    return;
  }

  let spent = 0;
  let purchased = 0;
  const touchedStars = {};
  while (true) {
    let bestStar = null;
    let bestCost = Infinity;
    for (let index = 0; index < stars.length; index += 1) {
      const star = stars[index];
      if (!canUpgradeStar(human, star, field)) {
        continue;
      }
      const cost = upgradeCost(star, field, human);
      if (bestStar === null || cost < bestCost || (cost === bestCost && star.name.localeCompare(bestStar.name) < 0)) {
        bestStar = star;
        bestCost = cost;
      }
    }

    if (!bestStar || spent + bestCost > spendCap || human.credits < bestCost) {
      break;
    }

    human.credits -= bestCost;
    spent += bestCost;
    purchased += 1;
    bestStar[field] += 1;
    touchedStars[bestStar.id] = true;
  }

  if (purchased <= 0) {
    showToast("No " + field + " upgrades fit within that budget.");
    return;
  }

  const starCount = Object.keys(touchedStars).length;
  const summary = "Empire batch upgraded " + titleCase(field) + " by " + purchased + " for " + spent + " credits across " + starCount + " star" + (starCount === 1 ? "" : "s") + ".";
  state.messages.unshift(makeMessage(state.clockHours, summary));
  showToast(summary);
}

export function buildGate(state, starId) {
  const star = getStar(state, starId);
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const cost = gateCost(human);
  if (star.ownerId !== HUMAN_PLAYER_ID || star.gate) {
    return;
  }
  if (human.credits < cost) {
    showToast("You need more credits for a warp gate.");
    return;
  }
  human.credits -= cost;
  star.gate = true;
  state.messages.unshift(makeMessage(state.clockHours, "Warp gate completed at " + star.name + "."));
}

export function buildCarrier(state, starId) {
  const star = getStar(state, starId);
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  if (star.ownerId !== HUMAN_PLAYER_ID) {
    return;
  }
  if (human.credits < carrierCost()) {
    showToast("You need more credits to commission a carrier.");
    return;
  }
  human.credits -= carrierCost();
  const carrier = createCarrierAtStar(state, HUMAN_PLAYER_ID, starId);
  getRouteOrderDraft(carrier.id);
  state.selection = { type: "carrier", id: carrier.id };
  app.ui.routeModeCarrierId = carrier.id;
  showToast(carrier.name + " is ready for orders.");
}

export function createCarrierAtStar(state, ownerId, starId) {
  const carrier = {
    id: state.nextCarrierId++,
    name: state.players[ownerId].name.split(" ")[0] + " " + carrierRomanSuffix(state, ownerId),
    ownerId,
    ships: 0,
    dockedStarId: starId,
    transit: null,
    route: [],
    launchQueued: false,
    resumeRouteAfterCombat: false
  };
  state.carriers.push(carrier);
  return carrier;
}

export function carrierRomanSuffix(state, ownerId) {
  const count = state.carriers.filter((carrier) => carrier.ownerId === ownerId).length + 1;
  const romans = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  return romans[Math.min(romans.length - 1, count - 1)];
}

export function transferShips(state, carrierId, amount) {
  const carrier = getCarrier(state, carrierId);
  if (!carrier || carrier.dockedStarId === null) {
    return;
  }
  const star = getStar(state, carrier.dockedStarId);
  if (star.ownerId !== HUMAN_PLAYER_ID) {
    return;
  }
  if (amount > 0) {
    const moved = Math.min(amount, Math.max(0, star.ships));
    star.ships -= moved;
    carrier.ships += moved;
  } else {
    const returned = Math.min(-amount, carrier.ships);
    carrier.ships -= returned;
    star.ships += returned;
  }
}

export function setTransferTarget(state, carrierId, target) {
  const carrier = getCarrier(state, carrierId);
  if (!carrier || carrier.dockedStarId === null) {
    return;
  }
  const star = getStar(state, carrier.dockedStarId);
  if (!star || star.ownerId !== HUMAN_PLAYER_ID) {
    return;
  }

  const totalShips = carrier.ships + star.ships;
  const input = document.getElementById(target === "carrier" ? "carrierTarget-" + carrierId : "starTarget-" + carrierId);
  if (!input) {
    return;
  }
  const desired = clamp(Number(input.value) || 0, 0, totalShips);
  if (target === "carrier") {
    carrier.ships = desired;
    star.ships = totalShips - desired;
  } else {
    star.ships = desired;
    carrier.ships = totalShips - desired;
  }
}

export function transferAllShips(state, carrierId, target) {
  const carrier = getCarrier(state, carrierId);
  if (!carrier || carrier.dockedStarId === null) {
    return;
  }
  const star = getStar(state, carrier.dockedStarId);
  if (!star || star.ownerId !== HUMAN_PLAYER_ID) {
    return;
  }
  const totalShips = carrier.ships + star.ships;
  if (target === "carrier") {
    carrier.ships = totalShips;
    star.ships = 0;
  } else {
    star.ships = totalShips;
    carrier.ships = 0;
  }
}

export function clearCarrierRoute(state, carrierId) {
  const carrier = getCarrier(state, carrierId);
  if (!carrier) {
    return;
  }
  carrier.route = [];
  carrier.launchQueued = false;
  carrier.resumeRouteAfterCombat = false;
  app.ui.routeModeCarrierId = null;
}

export function removeWaypoint(state, carrierId, index) {
  const carrier = getCarrier(state, carrierId);
  if (!carrier || index < 0 || index >= carrier.route.length) {
    return;
  }
  carrier.route.splice(index, 1);
  if (!carrier.route.length) {
    carrier.launchQueued = false;
    carrier.resumeRouteAfterCombat = false;
  }
}

export function queueCarrierLaunch(state, carrier) {
  if (!carrier || carrier.dockedStarId === null || !carrier.route.length) {
    return false;
  }
  const originId = carrier.dockedStarId;
  const destinationId = getWaypointStarId(carrier.route[0]);
  if (!canTravelDirect(state, carrier.ownerId, originId, destinationId)) {
    if (carrier.ownerId === HUMAN_PLAYER_ID) {
      showToast("Destination is outside propulsion range.");
    }
    return false;
  }
  if (carrier.launchQueued) {
    return false;
  }
  carrier.launchQueued = true;
  carrier.resumeRouteAfterCombat = false;
  state.messages.unshift(makeMessage(state.clockHours, carrier.name + " launch queued for " + getStar(state, destinationId).name + "."));
  return true;
}

export function launchCarrierIfPossible(state, carrier) {
  if (!carrier || carrier.dockedStarId === null || !carrier.route.length) {
    return false;
  }
  const originId = carrier.dockedStarId;
  const waypoint = carrier.route[0];
  const destinationId = getWaypointStarId(waypoint);
  if (!canTravelDirect(state, carrier.ownerId, originId, destinationId)) {
    if (carrier.ownerId === HUMAN_PLAYER_ID) {
      showToast("Destination is outside propulsion range.");
    }
    carrier.launchQueued = false;
    return false;
  }
  carrier.route.shift();
  const eta = travelHours(state, carrier.ownerId, originId, destinationId);
  carrier.transit = {
    fromStarId: originId,
    toStarId: destinationId,
    totalHours: eta,
    hoursRemaining: eta,
    order: getWaypointOrder(waypoint),
    finalTickDistance: distanceBetweenStars(getStar(state, originId), getStar(state, destinationId)) / eta
  };
  carrier.dockedStarId = null;
  carrier.launchQueued = false;
  carrier.resumeRouteAfterCombat = false;
  state.messages.unshift(makeMessage(state.clockHours, carrier.name + " launched for " + getStar(state, destinationId).name + "."));
  return true;
}

export function queueWaypoint(state, carrierId, starId) {
  const carrier = getCarrier(state, carrierId);
  if (!carrier) {
    return;
  }
  const anchorWaypoint = carrier.route.length ? carrier.route[carrier.route.length - 1] : null;
  const anchorId = anchorWaypoint ? getWaypointStarId(anchorWaypoint) : (carrier.transit ? carrier.transit.toStarId : carrier.dockedStarId);
  if (anchorId === null || !canTravelDirect(state, carrier.ownerId, anchorId, starId)) {
    showToast("That leg is beyond propulsion range.");
    return;
  }
  carrier.route.push(createWaypoint(starId, getRouteOrderDraft(carrier.id)));
  state.selection = { type: "carrier", id: carrier.id };
  app.ui.dirty = true;
}

export function destroyCarrier(state, carrierId, message) {
  for (let index = 0; index < state.carriers.length; index += 1) {
    if (state.carriers[index].id !== carrierId) {
      continue;
    }
    state.carriers.splice(index, 1);
    delete app.ui.routeOrderDrafts[carrierId];
    if (app.ui.routeModeCarrierId === carrierId) {
      app.ui.routeModeCarrierId = null;
    }
    if (state.selection && state.selection.type === "carrier" && state.selection.id === carrierId) {
      state.selection = null;
    }
    if (message) {
      state.messages.unshift(makeMessage(state.clockHours, message));
    }
    return;
  }
}

export function claimNeutralStar(state, star, ownerId) {
  if (star.ownerId !== null) {
    return;
  }
  star.ownerId = ownerId;
  star.shipProgress = 0;
  state.messages.unshift(makeMessage(state.clockHours, getPlayer(state, ownerId).name + " claimed " + star.name + "."));
}

export function humanSetRelation(state, targetId, relation) {
  const accepted = relation === "war" || relation === "truce" || relation === "neutral" || aiAcceptsRelation(state, targetId, relation);
  if (!accepted) {
    showToast(getPlayer(state, targetId).name + " refused the proposal.");
    adjustTrust(state, HUMAN_PLAYER_ID, targetId, -0.05);
    return;
  }
  setSymmetricRelation(state, HUMAN_PLAYER_ID, targetId, relation);
}

export function aiAcceptsRelation(state, aiId, relation) {
  const humanPower = computePower(state, HUMAN_PLAYER_ID);
  const aiPower = computePower(state, aiId);
  const trust = getPlayer(state, HUMAN_PLAYER_ID).trust[aiId];
  if (relation === "alliance") {
    return trust > 0.45 || humanPower > aiPower * 1.08;
  }
  if (relation === "truce") {
    return trust > 0.3 || aiPower < humanPower * 0.95;
  }
  return true;
}

export function giftCredits(state, targetId) {
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  if (human.credits < 25) {
    showToast("Not enough credits to send a gift.");
    return;
  }
  human.credits -= 25;
  getPlayer(state, targetId).credits += 25;
  adjustTrust(state, HUMAN_PLAYER_ID, targetId, 0.12);
  state.messages.unshift(makeMessage(state.clockHours, "You transferred 25 credits to " + getPlayer(state, targetId).name + "."));
}

export function shareTech(state, targetId) {
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const other = getPlayer(state, targetId);
  if (human.relations[targetId] !== "alliance") {
    showToast("Only allies will accept direct tech sharing.");
    return;
  }
  const focus = human.researchFocus;
  if (human.tech[focus] <= other.tech[focus]) {
    showToast("Your ally already matches your " + titleCase(focus) + " level.");
    return;
  }
  if (human.credits < 20) {
    showToast("You need 20 credits to coordinate the exchange.");
    return;
  }
  human.credits -= 20;
  other.tech[focus] += 1;
  adjustTrust(state, HUMAN_PLAYER_ID, targetId, 0.18);
  state.messages.unshift(makeMessage(state.clockHours, "You shared " + titleCase(focus) + " research with " + other.name + "."));
}

export function setSymmetricRelation(state, firstId, secondId, relation) {
  state.players[firstId].relations[secondId] = relation;
  state.players[secondId].relations[firstId] = relation;
  adjustTrust(state, firstId, secondId, relation === "alliance" ? 0.1 : relation === "war" ? -0.1 : 0.04);
  state.messages.unshift(makeMessage(
    state.clockHours,
    state.players[firstId].name + " and " + state.players[secondId].name + " are now in " + RELATIONS[relation].name.toLowerCase() + "."
  ));
}

export function adjustTrust(state, firstId, secondId, delta) {
  state.players[firstId].trust[secondId] = clamp(state.players[firstId].trust[secondId] + delta, 0, 1);
  state.players[secondId].trust[firstId] = clamp(state.players[secondId].trust[firstId] + delta * 0.72, 0, 1);
}
