import { app } from "../core/app-context.js";
import {
  EMPIRES,
  HUMAN_PLAYER_ID,
  PRODUCTION_CYCLE_HOURS,
  RELATIONS,
  STAR_NAMES,
  STORAGE_KEY,
  TECHS
} from "../core/config.js";
import { getStateSettings, isTechEnabled as isTechEnabledForState } from "../core/game-settings.js";
import { BULLETIN_TEXT } from "../../shared/bulletin-content.js";
import {
  clamp,
  distanceBetweenStars,
  distanceToPoint,
  isValidTechId,
  lerp,
  sanitizeResearchProgress,
  sanitizeWholeNumber,
  seededRandom
} from "../core/utils.js";

const TERRAIN_SEGMENT_SAMPLE_COUNT = 9;
const NEBULA_SCAN_PENALTY = 0.35;
const WARP_CURRENT_FULL_TRAVEL_MULTIPLIER = 0.75;
const WARP_CURRENT_PARTIAL_TRAVEL_MULTIPLIER = 0.9;
const SPARSE_VOID_SOURCE_SCAN_BONUS = 0.12;

export function createNewGame(seed) {
  const rng = seededRandom(seed);
  const state = {
    seed,
    running: true,
    paused: false,
    started: true,
    speed: 1,
    clockHours: 0,
    productionCountdown: PRODUCTION_CYCLE_HOURS,
    messages: [],
    bulletins: [],
    mailThreads: [],
    allianceRequests: [],
    selection: null,
    nextCarrierId: 1,
    nextMailThreadId: 1,
    nextMailMessageId: 1,
    nextBulletinId: 1,
    nextAllianceRequestId: 1,
    players: [],
    stars: [],
    carriers: [],
    wormholes: [],
    terrainRegions: [],
    intel: {
      focusTargetId: null,
      focusCooldownHours: 0,
      focusReadyInHours: 0,
      reconCost: 0,
      reconCooldownHours: 0,
      reconReadyInHours: 0,
      reports: [],
      launchAlerts: [],
      stars: [],
      carriers: [],
      players: []
    },
    visibility: {}
  };

  for (let index = 0; index < EMPIRES.length; index += 1) {
    const empire = EMPIRES[index];
    state.players.push({
      id: index,
      name: empire.name,
      color: empire.color,
      accent: empire.accent,
      temperament: empire.temperament,
      isHuman: index === HUMAN_PLAYER_ID,
      credits: 80,
      tech: {
        weapons: 1,
        propulsion: 1,
        scanning: 1,
        terraforming: 1,
        experimentation: 1,
        banking: 1,
        manufacturing: 1
      },
      researchFocus: "weapons",
      queuedResearchFocus: null,
      researchProgress: 0,
      defeated: false,
      trust: {},
      relations: {},
      hostilityUntil: {},
      scanSharing: {},
      intelFocusTargetId: null,
      stats: null
    });
  }

  initializeRelations(state);
  state.stars = generateStars(rng);
  assignHomeworlds(state);
  seedNeutralStars(rng, state);
  state.wormholes = createWormholes(rng, state.stars);
  state.carriers = createStartingCarriers(state);
  state.messages.push({ hour: 0, text: "Command uplink active. Expand quickly, upgrade with intent, and keep your carriers moving." });
  state.bulletins.push({ id: state.nextBulletinId++, hour: 0, text: BULLETIN_TEXT.initialBulletin, authorId: null, category: "news" });
  state.selection = { type: "star", id: state.players[HUMAN_PLAYER_ID].homeStarId };
  recomputeCaches(state);
  return state;
}

function initializeRelations(state) {
  for (let first = 0; first < state.players.length; first += 1) {
    for (let second = 0; second < state.players.length; second += 1) {
      if (first === second) {
        continue;
      }
      state.players[first].relations[second] = "neutral";
      state.players[first].trust[second] = 0.35 + Math.abs(Math.sin((first + 1) * (second + 2))) * 0.2;
    }
  }
}

function normalizeScanSharingConfig(config) {
  if (config && config.mode === "all") {
    return { mode: "all", starIds: [] };
  }
  const seen = {};
  const starIds = [];
  const rawStarIds = Array.isArray(config && config.starIds) ? config.starIds : Array.isArray(config) ? config : [];
  for (let index = 0; index < rawStarIds.length; index += 1) {
    const starId = sanitizeWholeNumber(rawStarIds[index]);
    if (seen[starId]) {
      continue;
    }
    seen[starId] = true;
    starIds.push(starId);
  }
  return { mode: "custom", starIds };
}

function normalizeScanSharingMap(map) {
  const normalized = {};
  const source = map || {};
  Object.keys(source).forEach((key) => {
    normalized[String(sanitizeWholeNumber(key))] = normalizeScanSharingConfig(source[key]);
  });
  return normalized;
}

function sanitizeOptionalWholeNumber(value) {
  return value === null || value === undefined ? null : sanitizeWholeNumber(value);
}

function normalizeIntelTechEstimates(estimates) {
  const source = estimates && typeof estimates === "object" ? estimates : {};
  const normalized = {};
  TECHS.forEach((tech) => {
    const entry = source[tech.id];
    if (!entry || typeof entry !== "object") {
      normalized[tech.id] = null;
      return;
    }
    const low = sanitizeWholeNumber(entry.low);
    const high = Math.max(low, sanitizeWholeNumber(entry.high));
    const confidence = entry.confidence === "confirmed" || entry.confidence === "probable" ? entry.confidence : "rumor";
    normalized[tech.id] = { low, high, confidence };
  });
  return normalized;
}

function normalizeResearchFocusEstimate(estimate) {
  if (!estimate || !isValidTechId(estimate.techId)) {
    return null;
  }
  return {
    techId: estimate.techId,
    confidence: estimate.confidence === "confirmed" || estimate.confidence === "probable" ? estimate.confidence : "rumor"
  };
}

function normalizeIntelSnapshot(intel) {
  const source = intel && typeof intel === "object" ? intel : {};
  return {
    focusTargetId: sanitizeOptionalWholeNumber(source.focusTargetId),
    focusCooldownHours: sanitizeWholeNumber(source.focusCooldownHours),
    focusReadyInHours: sanitizeWholeNumber(source.focusReadyInHours),
    reconCost: sanitizeWholeNumber(source.reconCost),
    reconCooldownHours: sanitizeWholeNumber(source.reconCooldownHours),
    reconReadyInHours: sanitizeWholeNumber(source.reconReadyInHours),
    reports: (Array.isArray(source.reports) ? source.reports : [])
      .filter((entry) => entry)
      .map((entry) => ({
        id: sanitizeWholeNumber(entry.id),
        hour: sanitizeWholeNumber(entry.hour),
        targetStarId: sanitizeWholeNumber(entry.targetStarId),
        targetStarName: String(entry.targetStarName || "").trim().slice(0, 48) || "Unknown star",
        dominantOwnerId: sanitizeOptionalWholeNumber(entry.dominantOwnerId),
        fleetLabel: String(entry.fleetLabel || "").trim().slice(0, 96) || "No major fleet concentration detected",
        industryLabel: String(entry.industryLabel || "").trim().slice(0, 96) || "No major industrial buildup detected",
        trafficLabel: String(entry.trafficLabel || "").trim().slice(0, 96) || "No unusual carrier traffic detected",
        weaponsLabel: String(entry.weaponsLabel || "").trim().slice(0, 96) || "No clear weapons edge detected",
        confidence: String(entry.confidence || "Rumor").trim().slice(0, 24) || "Rumor"
      })),
    launchAlerts: (Array.isArray(source.launchAlerts) ? source.launchAlerts : [])
      .filter((entry) => entry)
      .map((entry) => ({
        id: sanitizeWholeNumber(entry.id),
        hour: sanitizeWholeNumber(entry.hour),
        ownerId: sanitizeOptionalWholeNumber(entry.ownerId),
        sourceLabel: String(entry.sourceLabel || "").trim().slice(0, 48) || "Unknown origin",
        sizeLabel: String(entry.sizeLabel || "").trim().slice(0, 48) || "Launch detected",
        directionLabel: String(entry.directionLabel || "").trim().slice(0, 64) || "Direction unclear",
        confidence: String(entry.confidence || "Rumor").trim().slice(0, 24) || "Rumor"
      })),
    stars: (Array.isArray(source.stars) ? source.stars : [])
      .filter((entry) => entry)
      .map((entry) => ({
        starId: sanitizeWholeNumber(entry.starId),
        name: String(entry.name || "").trim().slice(0, 48) || "Unknown star",
        ownerId: sanitizeOptionalWholeNumber(entry.ownerId),
        invaderOwnerId: sanitizeOptionalWholeNumber(entry.invaderOwnerId),
        ships: sanitizeWholeNumber(entry.ships),
        economy: sanitizeWholeNumber(entry.economy),
        industry: sanitizeWholeNumber(entry.industry),
        science: sanitizeWholeNumber(entry.science),
        naturalResources: sanitizeWholeNumber(entry.naturalResources),
        gate: !!entry.gate,
        terrainRegionIds: Array.isArray(entry.terrainRegionIds) ? entry.terrainRegionIds.map((regionId) => sanitizeWholeNumber(regionId)) : [],
        lastSeenHour: sanitizeWholeNumber(entry.lastSeenHour),
        visible: !!entry.visible
      })),
    carriers: (Array.isArray(source.carriers) ? source.carriers : [])
      .filter((entry) => entry)
      .map((entry) => ({
        carrierId: sanitizeWholeNumber(entry.carrierId),
        name: String(entry.name || "").trim().slice(0, 48) || "Unknown carrier",
        ownerId: sanitizeOptionalWholeNumber(entry.ownerId),
        ships: sanitizeWholeNumber(entry.ships),
        dockedStarId: sanitizeOptionalWholeNumber(entry.dockedStarId),
        transit: entry.transit ? {
          fromStarId: sanitizeOptionalWholeNumber(entry.transit.fromStarId),
          toStarId: sanitizeOptionalWholeNumber(entry.transit.toStarId),
          hoursRemaining: sanitizeWholeNumber(entry.transit.hoursRemaining)
        } : null,
        lastSeenHour: sanitizeWholeNumber(entry.lastSeenHour),
        visible: !!entry.visible
      })),
    players: (Array.isArray(source.players) ? source.players : [])
      .filter((entry) => entry)
      .map((entry) => ({
        playerId: sanitizeOptionalWholeNumber(entry.playerId),
        name: String(entry.name || "").trim().slice(0, 48) || "Unknown empire",
        color: String(entry.color || "#ffffff").trim().slice(0, 24) || "#ffffff",
        lastSeenHour: sanitizeWholeNumber(entry.lastSeenHour),
        source: String(entry.source || "scan").trim().slice(0, 24) || "scan",
        focused: !!entry.focused,
        techEstimates: normalizeIntelTechEstimates(entry.techEstimates),
        researchFocusEstimate: normalizeResearchFocusEstimate(entry.researchFocusEstimate)
      }))
      .filter((entry) => entry.playerId !== null)
  };
}

export function getScanSharingConfig(state, ownerId, targetId) {
  const owner = getPlayer(state, ownerId);
  if (!owner) {
    return { mode: "custom", starIds: [] };
  }
  owner.scanSharing = normalizeScanSharingMap(owner.scanSharing);
  return normalizeScanSharingConfig(owner.scanSharing[String(targetId)]);
}

export function sharedScanStarIds(state, ownerId, viewerId) {
  const config = getScanSharingConfig(state, ownerId, viewerId);
  const ownedIds = {};
  ownedStarsFor(state, ownerId).forEach((star) => {
    ownedIds[star.id] = true;
  });
  if (config.mode === "all") {
    return Object.keys(ownedIds).map(Number).sort((first, second) => first - second);
  }
  return config.starIds.filter((starId) => ownedIds[starId]);
}

export function getMailThread(state, threadId) {
  return (state.mailThreads || []).find((thread) => thread.id === threadId) || null;
}

export function getMailThreadsForPlayer(state, playerId) {
  return (state.mailThreads || [])
    .filter((thread) => Array.isArray(thread.participantIds) && thread.participantIds.includes(playerId))
    .slice()
    .sort((first, second) => (second.updatedHour || 0) - (first.updatedHour || 0) || second.id - first.id);
}

export function getIncomingAllianceRequests(state, playerId) {
  return (state.allianceRequests || []).filter((request) => request.toId === playerId);
}

export function getOutgoingAllianceRequests(state, playerId) {
  return (state.allianceRequests || []).filter((request) => request.fromId === playerId);
}

function generateStars(rng) {
  const stars = [];
  for (let index = 0; index < 36; index += 1) {
    let x;
    let y;
    let z;
    do {
      x = (rng() - 0.5) * 1300;
      y = (rng() - 0.5) * 180;
      z = (rng() - 0.5) * 1000;
    } while (tooClose(stars, x, y, z, 120));

    stars.push({
      id: index,
      name: STAR_NAMES[index % STAR_NAMES.length] + (index >= STAR_NAMES.length ? " " + (index - STAR_NAMES.length + 2) : ""),
      x,
      y,
      z,
      ownerId: null,
      ships: 0,
      shipProgress: 0,
      economy: 0,
      industry: 0,
      science: 0,
      gate: false,
      homeworld: false,
      invaderOwnerId: null,
      invaderShips: 0,
      naturalResources: generateNaturalResources(rng),
      terrainRegionIds: []
    });
  }
  return stars;
}

function tooClose(stars, x, y, z, minDistance) {
  for (let index = 0; index < stars.length; index += 1) {
    const star = stars[index];
    const distance = Math.sqrt((star.x - x) * (star.x - x) + (star.y - y) * (star.y - y) + (star.z - z) * (star.z - z));
    if (distance < minDistance) {
      return true;
    }
  }
  return false;
}

function generateNaturalResources(rng) {
  return 5 + Math.floor(rng() * 21);
}

function assignHomeworlds(state) {
  const anchors = [
    { x: -470, z: -310 },
    { x: 430, z: -270 },
    { x: -430, z: 280 },
    { x: 460, z: 300 }
  ];

  for (let index = 0; index < state.players.length; index += 1) {
    const star = findClosestUnclaimedStar(state.stars, anchors[index].x, anchors[index].z);
    star.ownerId = state.players[index].id;
    star.homeworld = true;
    star.ships = 24;
    star.economy = 2;
    star.industry = 3;
    star.science = 2;
    star.gate = true;
    state.players[index].homeStarId = star.id;
  }
}

function findClosestUnclaimedStar(stars, x, z) {
  let best = null;
  let bestDistance = Infinity;
  for (let index = 0; index < stars.length; index += 1) {
    if (stars[index].ownerId !== null) {
      continue;
    }
    const dx = stars[index].x - x;
    const dz = stars[index].z - z;
    const distance = dx * dx + dz * dz;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = stars[index];
    }
  }
  return best;
}

function seedNeutralStars(rng, state) {
  for (let index = 0; index < state.stars.length; index += 1) {
    const star = state.stars[index];
    if (star.ownerId !== null) {
      continue;
    }
    star.economy = 0;
    star.industry = 0;
    star.science = 0;
    star.ships = 0;
    star.gate = false;
  }
}

function createWormholes(rng, stars) {
  const links = [];
  const used = {};

  while (links.length < 5) {
    const a = Math.floor(rng() * stars.length);
    const b = Math.floor(rng() * stars.length);
    if (a === b || used[a + ":" + b] || used[b + ":" + a]) {
      continue;
    }
    if (distanceBetweenStars(stars[a], stars[b]) < 180) {
      continue;
    }
    used[a + ":" + b] = true;
    links.push({ a, b });
  }

  return links;
}

function createStartingCarriers(state) {
  const carriers = [];
  for (let index = 0; index < state.players.length; index += 1) {
    carriers.push({
      id: state.nextCarrierId++,
      name: state.players[index].name.split(" ")[0] + " I",
      ownerId: index,
      ships: 8,
      dockedStarId: state.players[index].homeStarId,
      transit: null,
      route: [],
      launchQueued: false,
      resumeRouteAfterCombat: false
    });
    getStar(state, state.players[index].homeStarId).ships -= 8;
  }
  return carriers;
}

export function loadGame() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.players || !parsed.stars || !parsed.carriers) {
      return null;
    }
    return parsed;
  } catch (error) {
    return null;
  }
}

export function saveGame(state, manual) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return manual ? "saved" : "autosaved";
  } catch (error) {
    return "failed";
  }
}

export function normalizeGameState(state) {
  if (!state) {
    return createNewGame(Date.now());
  }

  state.messages = state.messages || [];
  state.bulletins = state.bulletins || [];
  state.mailThreads = state.mailThreads || [];
  state.allianceRequests = state.allianceRequests || [];
  state.visibility = state.visibility || {};
  state.terrainRegions = Array.isArray(state.terrainRegions) ? state.terrainRegions : [];
  state.intel = normalizeIntelSnapshot(state.intel);
  state.players = state.players || [];
  state.stars = state.stars || [];
  state.carriers = state.carriers || [];
  state.nextCarrierId = state.nextCarrierId || 1;
  state.nextMailThreadId = state.nextMailThreadId || 1;
  state.nextMailMessageId = state.nextMailMessageId || 1;
  state.nextBulletinId = state.nextBulletinId || 1;
  state.nextAllianceRequestId = state.nextAllianceRequestId || 1;
  state.started = state.started === undefined ? (state.clockHours > 0 || !state.paused) : !!state.started;

  state.players.forEach((player) => {
    const focusHidden = player.researchFocus === null;
    player.researchFocus = focusHidden ? null : (isValidTechId(player.researchFocus) ? player.researchFocus : TECHS[0].id);
    player.queuedResearchFocus = !focusHidden && isValidTechId(player.queuedResearchFocus) && player.queuedResearchFocus !== player.researchFocus
      ? player.queuedResearchFocus
      : null;
    player.researchProgress = focusHidden ? 0 : sanitizeResearchProgress(player.researchProgress);
    player.hostilityUntil = player.hostilityUntil || {};
    player.scanSharing = normalizeScanSharingMap(player.scanSharing);
    player.terrainDiscoveries = Array.isArray(player.terrainDiscoveries) ? player.terrainDiscoveries.map((regionId) => sanitizeWholeNumber(regionId)) : [];
    player.intelFocusTargetId = sanitizeOptionalWholeNumber(player.intelFocusTargetId);
    player.intelFocusReadyHour = sanitizeWholeNumber(player.intelFocusReadyHour);
  });

  state.mailThreads = state.mailThreads
    .filter((thread) => thread && Array.isArray(thread.participantIds))
    .map((thread) => ({
      id: sanitizeWholeNumber(thread.id),
      participantIds: thread.participantIds.map((participantId) => sanitizeWholeNumber(participantId)),
      subject: String(thread.subject || '').trim().slice(0, 72) || 'Open channel',
      createdHour: sanitizeWholeNumber(thread.createdHour),
      updatedHour: sanitizeWholeNumber(thread.updatedHour),
      messages: (thread.messages || []).map((message) => ({
        id: sanitizeWholeNumber(message.id),
        authorId: sanitizeWholeNumber(message.authorId),
        hour: sanitizeWholeNumber(message.hour),
        text: String(message.text || '').trim().slice(0, 600)
      })).filter((message) => message.text)
    }));
  state.allianceRequests = state.allianceRequests
    .filter((request) => request)
    .map((request) => ({
      id: sanitizeWholeNumber(request.id),
      fromId: sanitizeWholeNumber(request.fromId),
      toId: sanitizeWholeNumber(request.toId),
      createdHour: sanitizeWholeNumber(request.createdHour),
      status: request.status === 'accepted' || request.status === 'declined' ? request.status : 'pending'
    }))
    .filter((request) => request.status === 'pending');
  state.bulletins = state.bulletins
    .filter((entry) => entry)
    .map((entry) => ({
      id: sanitizeWholeNumber(entry.id),
      hour: sanitizeWholeNumber(entry.hour),
      text: String(entry.text || '').trim().slice(0, 280),
      authorId: entry.authorId === null || entry.authorId === undefined ? null : sanitizeWholeNumber(entry.authorId),
      category: entry.category === 'player' ? 'player' : 'news'
    }))
    .filter((entry) => entry.text);
  state.mailThreads.forEach((thread) => {
    if (thread.id >= state.nextMailThreadId) {
      state.nextMailThreadId = thread.id + 1;
    }
    thread.messages.forEach((message) => {
      if (message.id >= state.nextMailMessageId) {
        state.nextMailMessageId = message.id + 1;
      }
    });
  });
  state.bulletins.forEach((entry) => {
    if (entry.id >= state.nextBulletinId) {
      state.nextBulletinId = entry.id + 1;
    }
  });
  state.allianceRequests.forEach((request) => {
    if (request.id >= state.nextAllianceRequestId) {
      state.nextAllianceRequestId = request.id + 1;
    }
  });

  state.stars.forEach((star) => {
    star.shipProgress = sanitizeResearchProgress(star.shipProgress);
    star.naturalResources = sanitizeNaturalResources(star.naturalResources, state.seed, star);
    star.terrainRegionIds = Array.isArray(star.terrainRegionIds) ? star.terrainRegionIds.map((regionId) => sanitizeWholeNumber(regionId)) : [];
  });

  state.terrainRegions = state.terrainRegions
    .filter((region) => region)
    .map((region) => ({
      id: sanitizeWholeNumber(region.id),
      type: typeof region.type === 'string' ? region.type : 'nebula',
      label: String(region.label || '').trim().slice(0, 32) || 'Terrain',
      x: Number(region.x) || 0,
      y: Number(region.y) || 0,
      z: Number(region.z) || 0,
      radiusX: Math.max(40, Number(region.radiusX) || 0),
      radiusZ: Math.max(40, Number(region.radiusZ) || 0),
      angle: Number(region.angle) || 0,
      starIds: Array.isArray(region.starIds) ? region.starIds.map((starId) => sanitizeWholeNumber(starId)) : []
    }));

  state.carriers.forEach((carrier) => {
    carrier.route = normalizeRoute(carrier.route);
    carrier.launchQueued = !!carrier.launchQueued;
    carrier.resumeRouteAfterCombat = !!carrier.resumeRouteAfterCombat;
    if (carrier.transit) {
      carrier.transit.order = normalizeWaypointOrder(carrier.transit.order);
      carrier.transit.finalTickDistance = carrier.transit.finalTickDistance || 0;
    }
    if (carrier.id >= state.nextCarrierId) {
      state.nextCarrierId = carrier.id + 1;
    }
  });

  return state;
}

export function recomputeCaches(state) {
  const visibilityData = computeVisibilityData(state, HUMAN_PLAYER_ID);
  state.visibility = visibilityData.visible;
  Object.defineProperty(state, "_visibilityScanSources", {
    value: visibilityData.scanSources,
    writable: true,
    configurable: true,
    enumerable: false
  });
  for (let index = 0; index < state.players.length; index += 1) {
    state.players[index].stats = computePlayerStats(state, index);
  }
}

export function hasMatchStarted(state) {
  return !!(state && (state.started || state.clockHours > 0 || !state.paused));
}

export function isDarkGalaxyActive(state) {
  const mode = getStateSettings(state).darkGalaxy;
  if (mode === 'dark_galaxy') {
    return true;
  }
  if (mode === 'dark_start') {
    return !hasMatchStarted(state);
  }
  return false;
}

function pointInTerrainRegion(point, region) {
  const radiusX = Math.max(1, Number(region && region.radiusX) || 1);
  const radiusZ = Math.max(1, Number(region && region.radiusZ) || 1);
  const angle = Number(region && region.angle) || 0;
  const dx = (Number(point && point.x) || 0) - (Number(region && region.x) || 0);
  const dz = (Number(point && point.z) || 0) - (Number(region && region.z) || 0);
  const cosAngle = Math.cos(-angle);
  const sinAngle = Math.sin(-angle);
  const localX = dx * cosAngle - dz * sinAngle;
  const localZ = dx * sinAngle + dz * cosAngle;
  return (localX * localX) / (radiusX * radiusX) + (localZ * localZ) / (radiusZ * radiusZ) <= 1;
}

function terrainRegionsForStar(state, star, terrainType = null) {
  const regionIds = Array.isArray(star && star.terrainRegionIds) ? star.terrainRegionIds : [];
  if (!regionIds.length) {
    return [];
  }
  const regionSet = {};
  for (let index = 0; index < regionIds.length; index += 1) {
    regionSet[regionIds[index]] = true;
  }
  return (Array.isArray(state.terrainRegions) ? state.terrainRegions : []).filter((region) => {
    return regionSet[region.id] && (!terrainType || region.type === terrainType);
  });
}

function hasTerrainType(state, star, terrainType) {
  return terrainRegionsForStar(state, star, terrainType).length > 0;
}

function terrainSegmentOverlapRatio(region, startPoint, endPoint, samples = TERRAIN_SEGMENT_SAMPLE_COUNT) {
  const sampleCount = Math.max(2, Math.floor(samples));
  let insideCount = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    const ratio = index / (sampleCount - 1);
    const point = {
      x: (Number(startPoint && startPoint.x) || 0) + ((Number(endPoint && endPoint.x) || 0) - (Number(startPoint && startPoint.x) || 0)) * ratio,
      y: (Number(startPoint && startPoint.y) || 0) + ((Number(endPoint && endPoint.y) || 0) - (Number(startPoint && startPoint.y) || 0)) * ratio,
      z: (Number(startPoint && startPoint.z) || 0) + ((Number(endPoint && endPoint.z) || 0) - (Number(startPoint && startPoint.z) || 0)) * ratio
    };
    if (pointInTerrainRegion(point, region)) {
      insideCount += 1;
    }
  }
  return insideCount / sampleCount;
}

function terrainOverlapRatioForType(state, terrainType, startPoint, endPoint, samples = TERRAIN_SEGMENT_SAMPLE_COUNT) {
  let best = 0;
  const terrainRegions = Array.isArray(state.terrainRegions) ? state.terrainRegions : [];
  for (let index = 0; index < terrainRegions.length; index += 1) {
    const region = terrainRegions[index];
    if (region.type !== terrainType) {
      continue;
    }
    best = Math.max(best, terrainSegmentOverlapRatio(region, startPoint, endPoint, samples));
  }
  return best;
}

function scanSourceRangeMultiplier(state, sourceStar = null) {
  if (sourceStar && hasTerrainType(state, sourceStar, "sparse_void")) {
    return 1 + SPARSE_VOID_SOURCE_SCAN_BONUS;
  }
  return 1;
}

function scanRangeMultiplierForPath(state, sourcePoint, targetPoint) {
  const overlap = terrainOverlapRatioForType(state, "nebula", sourcePoint, targetPoint);
  return clamp(1 - overlap * NEBULA_SCAN_PENALTY, 0.45, 1);
}

function effectiveScanRangeForPair(state, baseRange, sourcePoint, targetPoint, sourceStar = null) {
  return baseRange * scanSourceRangeMultiplier(state, sourceStar) * scanRangeMultiplierForPath(state, sourcePoint, targetPoint);
}

function revealVisibleStarsFromSource(state, sourcePoint, sourceStar, baseRange, visible, queue) {
  const maxRange = baseRange * scanSourceRangeMultiplier(state, sourceStar);
  for (let index = 0; index < state.stars.length; index += 1) {
    const star = state.stars[index];
    const distance = distanceToPoint(star, sourcePoint);
    if (visible[star.id] || distance > maxRange) {
      continue;
    }
    const effectiveRange = effectiveScanRangeForPair(state, baseRange, sourcePoint, star, sourceStar);
    if (distance > effectiveRange) {
      continue;
    }
    visible[star.id] = true;
    queue.push(star.id);
  }
}

function revealStarById(state, starId, visible) {
  const star = getStar(state, starId);
  if (!star || visible[star.id]) {
    return;
  }
  visible[star.id] = true;
}

function computeVisibilityData(state, playerId) {
  const player = getPlayer(state, playerId);
  if (!player) {
    return { visible: {}, scanSources: [] };
  }

  const baseRange = scanningRange(player);
  const visible = {};
  const scanSources = [];
  const relayExpanded = {};
  const wormholeNeighbors = {};
  const queue = [];

  for (let linkIndex = 0; linkIndex < state.wormholes.length; linkIndex += 1) {
    const link = state.wormholes[linkIndex];
    wormholeNeighbors[link.a] = wormholeNeighbors[link.a] || [];
    wormholeNeighbors[link.a].push(link.b);
    wormholeNeighbors[link.b] = wormholeNeighbors[link.b] || [];
    wormholeNeighbors[link.b].push(link.a);
  }

  function addStarScanSource(starId) {
    if (relayExpanded[starId]) {
      return;
    }
    const star = getStar(state, starId);
    if (!star) {
      return;
    }
    relayExpanded[starId] = true;
    scanSources.push({ x: star.x, y: star.y, z: star.z, starId });
    revealVisibleStarsFromSource(state, star, star, baseRange, visible, queue);
  }

  function addPointScanSource(point) {
    scanSources.push({ x: point.x, y: point.y, z: point.z, starId: null });
    revealVisibleStarsFromSource(state, point, null, baseRange, visible, queue);
  }

  const owned = ownedStarsFor(state, playerId);
  const carriers = carriersForOwner(state, playerId);

  for (let ownedIndex = 0; ownedIndex < owned.length; ownedIndex += 1) {
    addStarScanSource(owned[ownedIndex].id);
  }

  for (let carrierIndex = 0; carrierIndex < carriers.length; carrierIndex += 1) {
    addPointScanSource(carrierWorldPosition(state, carriers[carrierIndex]));
  }

  for (let ownerId = 0; ownerId < state.players.length; ownerId += 1) {
    if (ownerId === playerId) {
      continue;
    }
    const sharedStarIds = sharedScanStarIds(state, ownerId, playerId);
    for (let sharedIndex = 0; sharedIndex < sharedStarIds.length; sharedIndex += 1) {
      addStarScanSource(sharedStarIds[sharedIndex]);
    }
  }

  for (let queueIndex = 0; queueIndex < queue.length; queueIndex += 1) {
    const starId = queue[queueIndex];
    const neighbors = wormholeNeighbors[starId] || [];
    for (let neighborIndex = 0; neighborIndex < neighbors.length; neighborIndex += 1) {
      revealStarById(state, neighbors[neighborIndex], visible);
    }
  }

  return { visible, scanSources };
}

function computeVisibility(state, playerId) {
  return computeVisibilityData(state, playerId).visible;
}

export function ensureSelectionIsValid(state) {
  if (!state.selection) {
    return;
  }
  if (state.selection.type === "star") {
    const star = getStar(state, state.selection.id);
    if (!star || !state.visibility[state.selection.id]) {
      state.selection = null;
    }
    return;
  }
  if (state.selection.type === "carrier") {
    const carrier = getCarrier(state, state.selection.id);
    if (!carrier || (carrier.ownerId !== HUMAN_PLAYER_ID && !isCarrierVisible(state, carrier))) {
      state.selection = null;
    }
  }
}

export function defaultWaypointOrder() {
  return { type: "none", amount: 0 };
}

export function normalizeWaypointOrder(order) {
  const normalized = order || defaultWaypointOrder();
  let type = normalized.type || "none";
  if (!isValidWaypointOrderType(type)) {
    type = "none";
  }
  return {
    type,
    amount: sanitizeWholeNumber(normalized.amount)
  };
}

export function createWaypoint(starId, order) {
  return {
    starId: Number(starId),
    order: normalizeWaypointOrder(order)
  };
}

export function getWaypointStarId(waypoint) {
  return typeof waypoint === "number" ? waypoint : waypoint.starId;
}

export function getWaypointOrder(waypoint) {
  return normalizeWaypointOrder(waypoint && waypoint.order);
}

function normalizeRoute(route) {
  return (route || []).map((waypoint) => {
    if (typeof waypoint === "number") {
      return createWaypoint(waypoint, defaultWaypointOrder());
    }
    if (waypoint && typeof waypoint.starId === "number") {
      return createWaypoint(waypoint.starId, waypoint.order);
    }
    if (waypoint && typeof waypoint.starId === "string") {
      return createWaypoint(Number(waypoint.starId), waypoint.order);
    }
    return null;
  }).filter(Boolean);
}

export function getRouteOrderDraft(carrierId) {
  if (!app.ui.routeOrderDrafts[carrierId]) {
    app.ui.routeOrderDrafts[carrierId] = defaultWaypointOrder();
  }
  return app.ui.routeOrderDrafts[carrierId];
}

export function waypointOrderUsesAmount(type) {
  return type === "drop_amount" || type === "collect_amount" || type === "garrison";
}

export function describeWaypointOrder(order) {
  if (order.type === "drop_all") {
    return "drop all";
  }
  if (order.type === "collect_all") {
    return "collect all";
  }
  if (order.type === "drop_amount") {
    return "drop " + order.amount;
  }
  if (order.type === "collect_amount") {
    return "collect " + order.amount;
  }
  if (order.type === "garrison") {
    return "garrison " + order.amount;
  }
  return "no transfer";
}

export function isValidWaypointOrderType(type) {
  return type === "none" ||
    type === "drop_all" ||
    type === "collect_all" ||
    type === "drop_amount" ||
    type === "collect_amount" ||
    type === "garrison";
}

export function getStar(state, id) {
  return state.stars.find((star) => star.id === id) || null;
}

export function getCarrier(state, id) {
  return state.carriers.find((carrier) => carrier.id === id) || null;
}

export function getPlayer(state, id) {
  return state.players[id];
}

export function ownedStarsFor(state, ownerId) {
  return state.stars.filter((star) => star.ownerId === ownerId);
}

export function carriersForOwner(state, ownerId) {
  return state.carriers.filter((carrier) => carrier.ownerId === ownerId);
}

export function countCarriersDockedAt(state, starId, ownerId) {
  return state.carriers.filter((carrier) => carrier.ownerId === ownerId && carrier.dockedStarId === starId).length;
}

export function dockedCarriersAtStar(state, starId, ownerId) {
  return state.carriers.filter((carrier) => {
    return carrier.dockedStarId === starId && (ownerId === undefined || carrier.ownerId === ownerId);
  });
}

export function dockedCarrierShipsAtStar(state, starId, ownerId) {
  return dockedCarriersAtStar(state, starId, ownerId).reduce((sum, carrier) => sum + carrier.ships, 0);
}

export function totalDefendingShipsAtStar(state, star) {
  if (star.ownerId === null) {
    return star.ships;
  }
  return star.ships + dockedCarrierShipsAtStar(state, star.id, star.ownerId);
}

export function computePlayerStats(state, playerId) {
  const stars = ownedStarsFor(state, playerId);
  const carriers = carriersForOwner(state, playerId);
  let ships = 0;
  let economy = 0;
  let industry = 0;
  let science = 0;

  for (let index = 0; index < stars.length; index += 1) {
    ships += stars[index].ships;
    economy += stars[index].economy;
    industry += stars[index].industry;
    science += stars[index].science;
  }

  for (let index = 0; index < carriers.length; index += 1) {
    ships += carriers[index].ships;
  }

  return {
    stars: stars.length,
    carriers: carriers.length,
    ships,
    economy,
    industry,
    science
  };
}

export function computePower(state, playerId) {
  const player = getPlayer(state, playerId);
  const stats = player.stats || computePlayerStats(state, playerId);
  let techPower = 0;
  TECHS.forEach((tech) => {
    techPower += player.tech[tech.id];
  });
  return Math.round(stats.ships + stats.industry * 4 + stats.economy * 2 + techPower * 8);
}

function travelTimeMultiplierForSegment(state, fromStar, toStar) {
  if (!fromStar || !toStar) {
    return 1;
  }
  const overlap = terrainOverlapRatioForType(state, "warp_current", fromStar, toStar);
  if (overlap <= 0) {
    return 1;
  }
  const fromRegions = terrainRegionsForStar(state, fromStar, "warp_current").map((region) => region.id);
  const toRegions = terrainRegionsForStar(state, toStar, "warp_current").map((region) => region.id);
  const sharedCurrent = fromRegions.some((regionId) => toRegions.includes(regionId));
  if (sharedCurrent && overlap >= 0.55) {
    return WARP_CURRENT_FULL_TRAVEL_MULTIPLIER;
  }
  if (overlap >= 0.18 || fromRegions.length || toRegions.length) {
    return WARP_CURRENT_PARTIAL_TRAVEL_MULTIPLIER;
  }
  return 1;
}

export function travelHours(state, ownerId, fromId, toId) {
  const from = getStar(state, fromId);
  const to = getStar(state, toId);
  if (isWormholeLink(state, fromId, toId)) {
    return 1;
  }
  let speed = 26;
  if (from.gate && to.gate) {
    speed = (26 + getPlayer(state, ownerId).tech.propulsion * 8) * 2.6;
  }
  const duration = distanceBetweenStars(from, to) / speed;
  return Math.max(1, Math.ceil(duration * travelTimeMultiplierForSegment(state, from, to)));
}

export function canTravelDirect(state, ownerId, fromId, toId) {
  if (fromId === toId) {
    return false;
  }
  if (isWormholeLink(state, fromId, toId)) {
    return true;
  }
  return distanceBetweenStars(getStar(state, fromId), getStar(state, toId)) <= hyperspaceRange(getPlayer(state, ownerId));
}

export function isWormholeLink(state, fromId, toId) {
  return state.wormholes.some((link) => {
    return (link.a === fromId && link.b === toId) || (link.b === fromId && link.a === toId);
  });
}

export function carrierWorldPosition(state, carrier) {
  if (carrier.transit) {
    const from = getStar(state, carrier.transit.fromStarId);
    const to = getStar(state, carrier.transit.toStarId);
    const ratio = 1 - carrier.transit.hoursRemaining / carrier.transit.totalHours;
    return {
      x: lerp(from.x, to.x, ratio),
      y: lerp(from.y, to.y, ratio) + 12,
      z: lerp(from.z, to.z, ratio)
    };
  }

  const star = getStar(state, carrier.dockedStarId);
  const offset = carrier.id % 5 * 7;
  return {
    x: star.x + offset,
    y: star.y + 16 + carrier.id % 3 * 4,
    z: star.z - offset
  };
}

export function carrierRouteWorldPoints(state, carrier) {
  const points = [carrierWorldPosition(state, carrier)];
  if (carrier.transit) {
    points.push(starToPoint(getStar(state, carrier.transit.toStarId)));
  }
  carrier.route.forEach((waypoint) => {
    points.push(starToPoint(getStar(state, getWaypointStarId(waypoint))));
  });
  return points;
}

export function starToPoint(star) {
  return { x: star.x, y: star.y, z: star.z };
}

export function scanningRange(player) {
  return 170 + player.tech.scanning * 55;
}

export function scanningRangeForSource(state, player, sourceStar = null) {
  return scanningRange(player) * scanSourceRangeMultiplier(state, sourceStar);
}

export function scanFootprintPoints(state, player, sourceStar, samples = 64, iterations = 8) {
  if (!sourceStar || !player) {
    return [];
  }
  const sourcePoint = starToPoint(sourceStar);
  const maxRange = scanningRangeForSource(state, player, sourceStar);
  const points = [];
  const sampleCount = Math.max(16, Math.floor(samples));
  const iterationCount = Math.max(4, Math.floor(iterations));
  for (let index = 0; index <= sampleCount; index += 1) {
    const angle = index / sampleCount * Math.PI * 2;
    let low = 0;
    let high = maxRange;
    for (let iteration = 0; iteration < iterationCount; iteration += 1) {
      const radius = (low + high) * 0.5;
      const targetPoint = {
        x: sourcePoint.x + Math.cos(angle) * radius,
        y: sourcePoint.y,
        z: sourcePoint.z + Math.sin(angle) * radius
      };
      if (radius <= effectiveScanRangeForPair(state, scanningRange(player), sourcePoint, targetPoint, sourceStar)) {
        low = radius;
      } else {
        high = radius;
      }
    }
    points.push({
      x: sourcePoint.x + Math.cos(angle) * low,
      y: sourcePoint.y,
      z: sourcePoint.z + Math.sin(angle) * low
    });
  }
  return points;
}

export function hyperspaceRange(player) {
  return 170 + player.tech.propulsion * 70;
}

export function researchCost(level) {
  return 24 + level * 18;
}

export function researchCostForTech(state, techId, level) {
  const settings = getStateSettings(state);
  const multiplier = settings.researchCosts[techId] === 'cheap'
    ? 0.75
    : settings.researchCosts[techId] === 'expensive'
      ? 1.35
      : 1;
  return Math.max(1, Math.ceil(researchCost(level) * multiplier));
}

export function upgradeCost(star, field, player) {
  const baseCost = (field === "industry" ? 22 : field === "science" ? 18 : 16) + star[field] * 10;
  return Math.max(5, Math.ceil(baseCost * resourceCostMultiplier(star, player)));
}

export function configuredUpgradeCost(state, star, field, player) {
  const settings = getStateSettings(state);
  const baseCost = (field === "industry" ? 22 : field === "science" ? 18 : 16) + star[field] * 10;
  const multiplier = settings.developmentCosts[field] === 'cheap'
    ? 0.8
    : settings.developmentCosts[field] === 'expensive'
      ? 1.25
      : 1;
  return Math.max(5, Math.ceil(baseCost * resourceCostMultiplier(star, player, state) * multiplier));
}

export function gateCost(player) {
  return Math.max(25, Math.ceil(75 * terraformingGateDiscount(player)));
}

export function configuredGateCost(state, player) {
  const settings = getStateSettings(state);
  const baseCost = settings.gateBuild === 'cheap' ? 38 : 75;
  return Math.max(25, Math.ceil(baseCost * terraformingGateDiscount(player, state)));
}

export function carrierCost() {
  return 25;
}

export function configuredCarrierCost(state) {
  return getStateSettings(state).carrierCost;
}

export function canUpgradeStar(player, star, field) {
  if (star.ownerId !== player.id) {
    return false;
  }
  return true;
}

export function areAllied(state, firstId, secondId) {
  return firstId !== null && secondId !== null && getPlayer(state, firstId).relations[secondId] === "alliance";
}

export function isHostile(state, firstId, secondId) {
  if (secondId === null) {
    return true;
  }
  return getPlayer(state, firstId).relations[secondId] === "war";
}

export function hostilityNoticeRemaining(state, firstId, secondId) {
  const player = getPlayer(state, firstId);
  if (!player || !player.hostilityUntil || secondId === null || secondId === undefined) {
    return 0;
  }
  const until = Number(player.hostilityUntil[secondId] || 0);
  return Math.max(0, until - state.clockHours);
}

export function canTradeWithPlayer(state, actorId, targetId) {
  const settings = getStateSettings(state);
  if (!settings.tradeScanning) {
    return true;
  }
  const actor = getPlayer(state, actorId);
  const targetStars = ownedStarsFor(state, targetId);
  if (!targetStars.length) {
    return false;
  }
  const baseRange = scanningRange(actor);
  for (let starIndex = 0; starIndex < state.stars.length; starIndex += 1) {
    const star = state.stars[starIndex];
    if (star.ownerId !== actorId) {
      continue;
    }
    const maxRange = baseRange * scanSourceRangeMultiplier(state, star);
    for (let targetIndex = 0; targetIndex < targetStars.length; targetIndex += 1) {
      const targetStar = targetStars[targetIndex];
      const distance = distanceBetweenStars(star, targetStar);
      if (distance > maxRange) {
        continue;
      }
      if (distance <= effectiveScanRangeForPair(state, baseRange, star, targetStar, star)) {
        return true;
      }
    }
  }
  const carriers = carriersForOwner(state, actorId);
  for (let carrierIndex = 0; carrierIndex < carriers.length; carrierIndex += 1) {
    const point = carrierWorldPosition(state, carriers[carrierIndex]);
    for (let targetIndex = 0; targetIndex < targetStars.length; targetIndex += 1) {
      const targetStar = targetStars[targetIndex];
      const distance = distanceToPoint(targetStar, point);
      if (distance > baseRange) {
        continue;
      }
      if (distance <= effectiveScanRangeForPair(state, baseRange, point, targetStar, null)) {
        return true;
      }
    }
  }
  return false;
}

export function techShareCost(state, actorId, targetId, techId = null) {
  const settings = getStateSettings(state);
  const actor = getPlayer(state, actorId);
  const other = getPlayer(state, targetId);
  const selectedTech = techId || (actor && actor.researchFocus);
  if (!actor || !other || !selectedTech) {
    return 0;
  }
  if (settings.tradeCost === 'free') {
    return 0;
  }
  if (settings.tradeCost === 'flat_20') {
    return 20;
  }
  return Math.max(25, (other.tech[selectedTech] + 1) * 25);
}

export function isTechEnabled(state, techId) {
  return isTechEnabledForState(state, techId);
}

export function carrierCurrentEtaHours(state, carrier) {
  if (!carrier) {
    return null;
  }
  if (carrier.transit) {
    return carrier.transit.hoursRemaining;
  }
  if (carrier.dockedStarId === null || !carrier.route.length) {
    return null;
  }
  return travelHours(state, carrier.ownerId, carrier.dockedStarId, getWaypointStarId(carrier.route[0])) + (carrier.launchQueued ? 1 : 0);
}

export function carrierFinalEtaHours(state, carrier) {
  if (!carrier) {
    return null;
  }

  const hasQueuedRoute = !!carrier.route.length;
  if (!carrier.transit && (carrier.dockedStarId === null || !hasQueuedRoute)) {
    return null;
  }

  let total = carrier.transit ? carrier.transit.hoursRemaining : (carrier.launchQueued ? 1 : 0);
  let originId = carrier.transit ? carrier.transit.toStarId : carrier.dockedStarId;

  for (let index = 0; index < carrier.route.length; index += 1) {
    const waypointId = getWaypointStarId(carrier.route[index]);
    total += travelHours(state, carrier.ownerId, originId, waypointId);
    originId = waypointId;
  }

  return total;
}

export function describeCarrierLocation(state, carrier) {
  if (carrier.transit) {
    return getStar(state, carrier.transit.fromStarId).name + " -> " + getStar(state, carrier.transit.toStarId).name + " (" + carrier.transit.hoursRemaining + "h)";
  }
  const suffix = carrier.launchQueued ? " (launch queued)" : "";
  return "Docked at " + getStar(state, carrier.dockedStarId).name + suffix;
}

export function isCarrierVisible(state, carrier) {
  if (!carrier) {
    return false;
  }
  if (carrier.ownerId === HUMAN_PLAYER_ID) {
    return true;
  }
  const scanSources = Array.isArray(state._visibilityScanSources)
    ? state._visibilityScanSources
    : computeVisibilityData(state, HUMAN_PLAYER_ID).scanSources;
  const point = carrierWorldPosition(state, carrier);
  const baseRange = scanningRange(getPlayer(state, HUMAN_PLAYER_ID));
  return scanSources.some((source) => {
    const sourceStar = source.starId !== null && source.starId !== undefined ? getStar(state, source.starId) : null;
    const maxRange = baseRange * scanSourceRangeMultiplier(state, sourceStar);
    const distance = distanceToPoint(source, point);
    if (distance > maxRange) {
      return false;
    }
    return distance <= effectiveScanRangeForPair(state, baseRange, source, point, sourceStar);
  });
}

export function naturalResourcesValue(star) {
  return sanitizeNaturalResources(star && star.naturalResources, 0, star);
}

export function effectiveNaturalResources(star, player, state = null) {
  const settings = state ? getStateSettings(state) : null;
  const terraformingLevel = (!settings || settings.terraformingEnabled) && player && player.tech ? Math.max(0, player.tech.terraforming) : 0;
  return terraformingLevel * 5 + naturalResourcesValue(star);
}

function resourceCostMultiplier(star, player, state = null) {
  return clamp(1.3 - effectiveNaturalResources(star, player, state) * 0.02, 0.45, 1.15);
}

function terraformingGateDiscount(player, state = null) {
  const settings = state ? getStateSettings(state) : null;
  if ((!player || !player.tech) || (settings && !settings.terraformingEnabled)) {
    return 1;
  }
  return clamp(1 - Math.max(0, player.tech.terraforming - 1) * 0.06, 0.5, 1);
}

function sanitizeNaturalResources(value, seed, star) {
  const parsed = Number(value);
  if (isFinite(parsed) && parsed >= 0) {
    return Math.floor(parsed);
  }
  const hash = Math.abs(Math.sin((seed || 1) * 0.001 + (star ? star.id : 0) * 12.9898 + (star ? star.x : 0) * 0.01 + (star ? star.z : 0) * 0.01)) * 43758.5453;
  return 5 + Math.floor((hash - Math.floor(hash)) * 21);
}
