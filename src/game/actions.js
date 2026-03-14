import { app } from "../core/app-context.js";
import { HUMAN_PLAYER_ID, RELATIONS } from "../core/config.js";
import { makeMessage, showToast } from "../core/feedback.js";
import { getStateSettings } from "../core/game-settings.js";
import { formatBulletinTemplate } from "../../shared/bulletin-content.js";
import {
  canTradeWithPlayer,
  canTravelDirect,
  carrierCost,
  gateCost,
  getCarrier,
  getMailThread,
  getPlayer,
  getRouteOrderDraft,
  getScanSharingConfig,
  ownedStarsFor,
  getStar,
  getWaypointOrder,
  getWaypointStarId,
  techShareCost,
  upgradeCost,
  canUpgradeStar,
  createWaypoint,
  computePower,
  travelHours
} from "./model.js";
import { clamp, distanceBetweenStars, sanitizeWholeNumber, titleCase } from "../core/utils.js";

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

function makeBulletinEntry(state, text, authorId = null, category = "news") {
  const entry = {
    id: state.nextBulletinId || 1,
    hour: state.clockHours,
    text,
    authorId,
    category
  };
  state.nextBulletinId = entry.id + 1;
  return entry;
}

export function pushBulletin(state, text, authorId = null, category = "news") {
  state.bulletins = state.bulletins || [];
  state.bulletins.unshift(makeBulletinEntry(state, text, authorId, category));
  if (state.bulletins.length > 180) {
    state.bulletins.length = 180;
  }
}

function clearAllianceRequestsBetween(state, firstId, secondId) {
  state.allianceRequests = (state.allianceRequests || []).filter((request) => {
    return !(request && ((request.fromId === firstId && request.toId === secondId) || (request.fromId === secondId && request.toId === firstId)));
  });
}

function findPendingAllianceRequest(state, fromId, toId) {
  return (state.allianceRequests || []).find((request) => request.fromId === fromId && request.toId === toId) || null;
}

function clearScanSharingBetween(state, firstId, secondId) {
  const first = getPlayer(state, firstId);
  const second = getPlayer(state, secondId);
  if (first && first.scanSharing) {
    delete first.scanSharing[String(secondId)];
  }
  if (second && second.scanSharing) {
    delete second.scanSharing[String(firstId)];
  }
}

export function updateScanSharing(state, targetId, mode = "custom", starIds = null, actorId = HUMAN_PLAYER_ID, announce = true) {
  const actor = getPlayer(state, actorId);
  const target = getPlayer(state, targetId);
  if (!actor || !target || actorId === targetId) {
    showToast("Scanning data can only be shared with another empire.");
    return null;
  }
  const ownedIds = {};
  ownedStarsFor(state, actorId).forEach((star) => {
    ownedIds[star.id] = true;
  });
  let config;
  if (mode === "all") {
    config = { mode: "all", starIds: [] };
  } else {
    const seen = {};
    const filtered = [];
    (starIds || []).forEach((starId) => {
      const normalized = sanitizeWholeNumber(starId);
      if (!ownedIds[normalized] || seen[normalized]) {
        return;
      }
      seen[normalized] = true;
      filtered.push(normalized);
    });
    config = { mode: "custom", starIds: filtered };
  }
  actor.scanSharing = actor.scanSharing || {};
  actor.scanSharing[String(targetId)] = config;
  if (announce) {
    const description = config.mode === "all" ? "all scanners" : (config.starIds.length + " scanner" + (config.starIds.length === 1 ? "" : "s"));
    state.messages.unshift(makeMessage(state.clockHours, actor.name + " updated shared scanning for " + target.name + " (" + description + ")."));
  }
  return config;
}

function grantDefaultAllianceScanSharing(state, firstId, secondId) {
  updateScanSharing(state, secondId, "all", null, firstId, false);
  updateScanSharing(state, firstId, "all", null, secondId, false);
}

export function humanSetRelation(state, targetId, relation) {
  if (relation === "alliance") {
    requestAlliance(state, targetId);
    return;
  }
  const accepted = relation === "war" || relation === "truce" || relation === "neutral" || aiAcceptsRelation(state, targetId, relation);
  if (!accepted) {
    showToast(getPlayer(state, targetId).name + " refused the proposal.");
    adjustTrust(state, HUMAN_PLAYER_ID, targetId, -0.05);
    return;
  }
  setSymmetricRelation(state, HUMAN_PLAYER_ID, targetId, relation);
}

export function requestAlliance(state, targetId, actorId = HUMAN_PLAYER_ID) {
  const settings = getStateSettings(state);
  if (!settings.formalAlliances) {
    showToast("Formal alliances are disabled in this room.");
    return null;
  }
  if (actorId === targetId) {
    return null;
  }
  const actor = getPlayer(state, actorId);
  const target = getPlayer(state, targetId);
  if (!target || target.defeated) {
    showToast("That empire cannot answer diplomacy right now.");
    return null;
  }
  if (actor.relations[targetId] === "alliance") {
    showToast("You are already allied.");
    return null;
  }
  const reverseRequest = findPendingAllianceRequest(state, targetId, actorId);
  if (reverseRequest) {
    respondAllianceRequest(state, reverseRequest.id, true, actorId);
    return reverseRequest;
  }
  if (findPendingAllianceRequest(state, actorId, targetId)) {
    showToast("Alliance request already sent.");
    return null;
  }
  if (!target.isHuman) {
    if (!aiAcceptsRelation(state, targetId, "alliance")) {
      showToast(target.name + " refused the alliance proposal.");
      adjustTrust(state, actorId, targetId, -0.05);
      return null;
    }
    setSymmetricRelation(state, actorId, targetId, "alliance");
    return null;
  }
  const request = {
    id: state.nextAllianceRequestId || 1,
    fromId: actorId,
    toId: targetId,
    createdHour: state.clockHours,
    status: "pending"
  };
  state.nextAllianceRequestId = request.id + 1;
  state.allianceRequests = state.allianceRequests || [];
  state.allianceRequests.unshift(request);
  state.messages.unshift(makeMessage(state.clockHours, actor.name + " proposed a formal alliance to " + target.name + "."));
  return request;
}

export function respondAllianceRequest(state, requestId, accept, actorId = HUMAN_PLAYER_ID) {
  const request = (state.allianceRequests || []).find((entry) => entry.id === requestId && entry.toId === actorId);
  if (!request) {
    showToast("Alliance request is no longer available.");
    return null;
  }
  state.allianceRequests = state.allianceRequests.filter((entry) => entry.id !== requestId);
  if (accept) {
    setSymmetricRelation(state, request.fromId, request.toId, "alliance");
  } else {
    adjustTrust(state, request.fromId, request.toId, -0.03);
    state.messages.unshift(makeMessage(state.clockHours, getPlayer(state, actorId).name + " declined an alliance proposal from " + getPlayer(state, request.fromId).name + "."));
  }
  return request;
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

export function giftCredits(state, targetId, amount) {
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const other = getPlayer(state, targetId);
  const value = sanitizeWholeNumber(amount);
  if (value <= 0) {
    showToast("Gift amount must be above zero.");
    return;
  }
  if (!canTradeWithPlayer(state, HUMAN_PLAYER_ID, targetId)) {
    showToast("Trade scanning rules prevent that transfer right now.");
    return;
  }
  if (human.credits < value) {
    showToast("Not enough credits to send that gift.");
    return;
  }
  human.credits -= value;
  other.credits += value;
  adjustTrust(state, HUMAN_PLAYER_ID, targetId, Math.min(0.22, 0.04 + value / 500));
  state.messages.unshift(makeMessage(state.clockHours, "You transferred " + value + " credits to " + other.name + "."));
}

export function shareTech(state, targetId, techId) {
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const other = getPlayer(state, targetId);
  const selectedTech = techId || human.researchFocus;
  if (human.relations[targetId] !== "alliance") {
    showToast("Only allies will accept direct tech sharing.");
    return;
  }
  if (!canTradeWithPlayer(state, HUMAN_PLAYER_ID, targetId)) {
    showToast("Trade scanning rules prevent that exchange right now.");
    return;
  }
  if (!selectedTech) {
    showToast("Choose a technology to share.");
    return;
  }
  if (human.tech[selectedTech] <= other.tech[selectedTech]) {
    showToast("Your ally already matches your " + titleCase(selectedTech) + " level.");
    return;
  }
  const cost = techShareCost(state, HUMAN_PLAYER_ID, targetId, selectedTech);
  if (human.credits < cost) {
    showToast("You need " + cost + " credits to coordinate the exchange.");
    return;
  }
  human.credits -= cost;
  other.tech[selectedTech] += 1;
  adjustTrust(state, HUMAN_PLAYER_ID, targetId, 0.18);
  state.messages.unshift(makeMessage(state.clockHours, "You shared " + titleCase(selectedTech) + " research with " + other.name + " for " + cost + " credits."));
}

export function createMailThread(state, participantIds, subject, body, actorId = HUMAN_PLAYER_ID) {
  const participants = [];
  const seen = {};
  (participantIds || []).forEach((participantId) => {
    const normalized = sanitizeWholeNumber(participantId);
    if (normalized === actorId || seen[normalized] || !getPlayer(state, normalized)) {
      return;
    }
    seen[normalized] = true;
    participants.push(normalized);
  });
  const subjectValue = String(subject || "").trim().slice(0, 72) || "Open channel";
  const bodyValue = String(body || "").trim().slice(0, 600);
  if (!participants.length) {
    showToast("Choose at least one other empire for the thread.");
    return null;
  }
  if (!bodyValue) {
    showToast("Mail body cannot be empty.");
    return null;
  }
  const thread = {
    id: state.nextMailThreadId || 1,
    participantIds: [actorId].concat(participants),
    subject: subjectValue,
    createdHour: state.clockHours,
    updatedHour: state.clockHours,
    messages: [{
      id: state.nextMailMessageId || 1,
      authorId: actorId,
      hour: state.clockHours,
      text: bodyValue
    }]
  };
  state.nextMailThreadId = thread.id + 1;
  state.nextMailMessageId = thread.messages[0].id + 1;
  state.mailThreads = state.mailThreads || [];
  state.mailThreads.unshift(thread);
  return thread;
}

export function replyMailThread(state, threadId, body, actorId = HUMAN_PLAYER_ID) {
  const thread = getMailThread(state, threadId);
  const bodyValue = String(body || "").trim().slice(0, 600);
  if (!thread || !thread.participantIds.includes(actorId)) {
    showToast("Mail thread is unavailable.");
    return null;
  }
  if (!bodyValue) {
    showToast("Mail body cannot be empty.");
    return null;
  }
  const message = {
    id: state.nextMailMessageId || 1,
    authorId: actorId,
    hour: state.clockHours,
    text: bodyValue
  };
  state.nextMailMessageId = message.id + 1;
  thread.messages.push(message);
  if (thread.messages.length > 80) {
    thread.messages.splice(0, thread.messages.length - 80);
  }
  thread.updatedHour = state.clockHours;
  state.mailThreads.sort((first, second) => (second.updatedHour || 0) - (first.updatedHour || 0) || second.id - first.id);
  return message;
}

export function postBulletin(state, text, actorId = HUMAN_PLAYER_ID) {
  const body = String(text || "").trim().slice(0, 280);
  if (!body) {
    showToast("Bulletin post cannot be empty.");
    return null;
  }
  pushBulletin(state, body, actorId, "player");
  return body;
}

export function setSymmetricRelation(state, firstId, secondId, relation) {
  const settings = getStateSettings(state);
  const firstPlayer = state.players[firstId];
  const secondPlayer = state.players[secondId];
  const previousRelation = firstPlayer.relations[secondId] || "neutral";
  firstPlayer.relations[secondId] = relation;
  secondPlayer.relations[firstId] = relation;
  clearAllianceRequestsBetween(state, firstId, secondId);
  if (relation === "alliance") {
    grantDefaultAllianceScanSharing(state, firstId, secondId);
  }
  if (relation === "war") {
    clearScanSharingBetween(state, firstId, secondId);
  }
  let summary;
  if (relation === "war" && previousRelation === "alliance" && settings.allianceBreakDelayHours > 0) {
    const warHour = state.clockHours + settings.allianceBreakDelayHours;
    firstPlayer.hostilityUntil[secondId] = warHour;
    secondPlayer.hostilityUntil[firstId] = warHour;
    summary = formatBulletinTemplate("warDeclaredDelayed", {
      firstPlayer: firstPlayer.name,
      secondPlayer: secondPlayer.name,
      hours: settings.allianceBreakDelayHours
    });
  } else {
    delete firstPlayer.hostilityUntil[secondId];
    delete secondPlayer.hostilityUntil[firstId];
    summary = relation === "war"
      ? formatBulletinTemplate("warDeclaredImmediate", { firstPlayer: firstPlayer.name, secondPlayer: secondPlayer.name })
      : firstPlayer.name + " and " + secondPlayer.name + " are now in " + RELATIONS[relation].name.toLowerCase() + ".";
  }
  adjustTrust(state, firstId, secondId, relation === "alliance" ? 0.1 : relation === "war" ? -0.1 : 0.04);
  state.messages.unshift(makeMessage(state.clockHours, summary));
  if (relation === "war") {
    pushBulletin(state, summary, null, "news");
  }
}

export function adjustTrust(state, firstId, secondId, delta) {
  state.players[firstId].trust[secondId] = clamp(state.players[firstId].trust[secondId] + delta, 0, 1);
  state.players[secondId].trust[firstId] = clamp(state.players[secondId].trust[firstId] + delta * 0.72, 0, 1);
}
