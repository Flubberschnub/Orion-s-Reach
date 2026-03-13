(function () {
  "use strict";

  var STORAGE_KEY = "orions-reach-save-v1";
  var REAL_MS_PER_GAME_HOUR = 1000;
  var PRODUCTION_CYCLE_HOURS = 24;
  var AI_INTERVAL_HOURS = 6;
  var AUTOSAVE_HOURS = 12;
  var HUMAN_PLAYER_ID = 0;

  var TECHS = [
    { id: "weapons", name: "Weapons", description: "Increases combat damage dealt by every firing ship." },
    { id: "propulsion", name: "Propulsion", description: "Extends hyperspace range and shortens travel times." },
    { id: "scanning", name: "Scanning", description: "Expands sensor range around stars and moving carriers." },
    { id: "terraforming", name: "Terraforming", description: "Reduces infrastructure upgrade costs across your empire." },
    { id: "experimentation", name: "Experimentation", description: "Improves research generated across your empire every tick." },
    { id: "banking", name: "Banking", description: "Improves credits earned by every point of Economy." },
    { id: "manufacturing", name: "Manufacturing", description: "Improves ship output from Industry." }
  ];

  var STAR_NAMES = [
    "Aegir", "Alecto", "Astraeus", "Brizo", "Callirrhoe", "Carina", "Chione", "Cetus",
    "Delphin", "Dione", "Electra", "Erebus", "Euanthe", "Galatea", "Halcyon", "Helios",
    "Hyperion", "Ianthe", "Iris", "Janus", "Kairos", "Leucothea", "Lynx", "Merope",
    "Nereid", "Notus", "Nyx", "Ocyrhoe", "Orpheus", "Pallas", "Pelagia", "Pharos",
    "Rhea", "Selene", "Sirona", "Talassa", "Theia", "Thule", "Titan", "Umbriel",
    "Vela", "Xanthe", "Zephyrus"
  ];

  var EMPIRES = [
    { name: "Aurora Combine", color: "#7cd9ff", accent: "#c4f4ff", temperament: 0.34 },
    { name: "Crimson Dominion", color: "#ff7f8a", accent: "#ffd3d9", temperament: 0.72 },
    { name: "Viridian League", color: "#8fe7aa", accent: "#dafbe2", temperament: 0.44 },
    { name: "Amber Syndicate", color: "#ffc878", accent: "#ffe6be", temperament: 0.58 }
  ];

  var RELATIONS = {
    war: { name: "War", color: "#ff7e7e" },
    neutral: { name: "Neutral", color: "#9cb6cf" },
    truce: { name: "Truce", color: "#ffcf8a" },
    alliance: { name: "Alliance", color: "#9ef7d3" }
  };

  var app = {
    dom: {},
    ctx: null,
    state: null,
    ui: {
      activeTab: "overview",
      overlayHelpOpen: false,
      overlayStatsOpen: false,
      routeModeCarrierId: null,
      toastTimer: 0,
      dirty: true,
      forceSelectionRender: false,
      routeOrderDrafts: {},
      camera: {
        distance: 980,
        yaw: -0.75,
        pitch: 0.58,
        target: { x: 0, y: 0, z: 0 }
      },
      backgroundStars: [],
      hitTargets: [],
      pointers: {},
      pendingTap: null,
      gesture: null,
      frameLast: 0,
      accumulator: 0
    }
  };

  window.addEventListener("load", init);

  function init() {
    cacheDom();
    buildBackgroundStars();
    bindUi();
    var loaded = loadGame();
    app.state = normalizeGameState(loaded || createNewGame(Date.now()));
    app.ui.overlayHelpOpen = !loaded;
    recomputeCaches(app.state);
    ensureSelectionIsValid();
    resizeCanvas();
    app.ui.dirty = true;
    requestAnimationFrame(frame);
  }

  function cacheDom() {
    app.dom.canvas = document.getElementById("galaxyCanvas");
    app.ctx = app.dom.canvas.getContext("2d");
    app.dom.clockLabel = document.getElementById("clockLabel");
    app.dom.creditsLabel = document.getElementById("creditsLabel");
    app.dom.researchLabel = document.getElementById("researchLabel");
    app.dom.empireSummary = document.getElementById("empireSummary");
    app.dom.ownedStarsList = document.getElementById("ownedStarsList");
    app.dom.carrierList = document.getElementById("carrierList");
    app.dom.ownedStarCount = document.getElementById("ownedStarCount");
    app.dom.carrierCount = document.getElementById("carrierCount");
    app.dom.selectionContent = document.getElementById("selectionContent");
    app.dom.tabContent = document.getElementById("tabContent");
    app.dom.tabStrip = document.getElementById("tabStrip");
    app.dom.pauseBtn = document.getElementById("pauseBtn");
    app.dom.helpOverlay = document.getElementById("helpOverlay");
    app.dom.statsOverlay = document.getElementById("statsOverlay");
    app.dom.statsContent = document.getElementById("statsContent");
    app.dom.toast = document.getElementById("toast");
    app.dom.waypointBanner = document.getElementById("waypointBanner");
  }

  function bindUi() {
    window.addEventListener("resize", resizeCanvas);
    document.body.addEventListener("click", handleActionClick);
    document.body.addEventListener("input", handleFieldInput);
    document.body.addEventListener("change", handleFieldInput);
    app.dom.canvas.addEventListener("pointerdown", onPointerDown);
    app.dom.canvas.addEventListener("pointermove", onPointerMove);
    app.dom.canvas.addEventListener("pointerup", onPointerUp);
    app.dom.canvas.addEventListener("pointercancel", onPointerUp);
    app.dom.canvas.addEventListener("wheel", onWheel, { passive: false });
  }

  function handleFieldInput(event) {
    var field = event.target.dataset.field;
    if (!field) {
      return;
    }

    if (field === "waypoint-order-type" || field === "waypoint-order-amount") {
      var carrierId = Number(event.target.dataset.id);
      var draft = getRouteOrderDraft(carrierId);
      if (field === "waypoint-order-type") {
        draft.type = event.target.value;
        syncWaypointAmountFieldDisabled("draft", carrierId, null, draft.type);
      } else {
        draft.amount = sanitizeWholeNumber(event.target.value);
      }
      app.ui.dirty = true;
      return;
    }

    if (field === "route-waypoint-type" || field === "route-waypoint-amount") {
      var carrier = getCarrier(app.state, Number(event.target.dataset.id));
      var waypointIndex = Number(event.target.dataset.index);
      if (!carrier || !carrier.route[waypointIndex]) {
        return;
      }

      var order = getWaypointOrder(carrier.route[waypointIndex]);
      if (field === "route-waypoint-type") {
        order.type = event.target.value;
        syncWaypointAmountFieldDisabled("route", carrier.id, waypointIndex, order.type);
      } else {
        order.amount = sanitizeWholeNumber(event.target.value);
      }
      carrier.route[waypointIndex].order = normalizeWaypointOrder(order);
      app.ui.dirty = true;
    }
  }

  function frame(timestamp) {
    if (!app.ui.frameLast) {
      app.ui.frameLast = timestamp;
    }

    var delta = Math.min(250, timestamp - app.ui.frameLast);
    app.ui.frameLast = timestamp;

    if (app.state.running && !app.state.paused) {
      app.ui.accumulator += delta;
      var interval = REAL_MS_PER_GAME_HOUR / app.state.speed;
      while (app.ui.accumulator >= interval) {
        advanceGameHour();
        app.ui.accumulator -= interval;
      }
    }

    if (app.ui.toastTimer > 0) {
      app.ui.toastTimer -= delta;
      if (app.ui.toastTimer <= 0) {
        app.dom.toast.classList.add("hidden");
      }
    }

    renderScene();
    if (app.ui.dirty) {
      renderHud();
      app.ui.dirty = false;
    }

    requestAnimationFrame(frame);
  }

  function resizeCanvas() {
    var dpr = window.devicePixelRatio || 1;
    app.dom.canvas.width = Math.floor(window.innerWidth * dpr);
    app.dom.canvas.height = Math.floor(window.innerHeight * dpr);
    app.dom.canvas.style.width = window.innerWidth + "px";
    app.dom.canvas.style.height = window.innerHeight + "px";
    app.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    app.ui.dirty = true;
  }

  function createNewGame(seed) {
    var rng = seededRandom(seed);
    var state = {
      seed: seed,
      running: true,
      paused: false,
      speed: 1,
      clockHours: 0,
      productionCountdown: PRODUCTION_CYCLE_HOURS,
      messages: [],
      selection: null,
      nextCarrierId: 1,
      players: [],
      stars: [],
      carriers: [],
      wormholes: [],
      visibility: {}
    };

    for (var p = 0; p < EMPIRES.length; p += 1) {
      var empire = EMPIRES[p];
      state.players.push({
        id: p,
        name: empire.name,
        color: empire.color,
        accent: empire.accent,
        temperament: empire.temperament,
        isHuman: p === HUMAN_PLAYER_ID,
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
        stats: null
      });
    }

    initializeRelations(state);
    state.stars = generateStars(rng);
    assignHomeworlds(state);
    seedNeutralStars(rng, state);
    state.wormholes = createWormholes(rng, state.stars);
    state.carriers = createStartingCarriers(state);
    state.messages.push(makeMessage(0, "Command uplink active. Expand quickly, upgrade with intent, and keep your carriers moving."));
    state.selection = { type: "star", id: state.players[HUMAN_PLAYER_ID].homeStarId };
    recomputeCaches(state);
    return state;
  }

  function initializeRelations(state) {
    var i;
    var j;
    for (i = 0; i < state.players.length; i += 1) {
      for (j = 0; j < state.players.length; j += 1) {
        if (i === j) {
          continue;
        }
        state.players[i].trust[j] = 0.5;
        state.players[i].relations[j] = "neutral";
      }
    }
  }

  function generateStars(rng) {
    var stars = [];
    var attempts = 0;
    while (stars.length < 26 && attempts < 1600) {
      attempts += 1;
      var angle = rng() * Math.PI * 2;
      var radius = 110 + Math.pow(rng(), 0.78) * 430;
      var x = Math.cos(angle) * radius;
      var z = Math.sin(angle) * radius;
      var y = (rng() - 0.5) * 140;
      if (tooClose(stars, x, y, z, 120)) {
        continue;
      }
      stars.push({
        id: stars.length,
        name: STAR_NAMES[stars.length % STAR_NAMES.length] + (stars.length >= STAR_NAMES.length ? " " + (Math.floor(stars.length / STAR_NAMES.length) + 1) : ""),
        x: x,
        y: y,
        z: z,
        ownerId: null,
        ships: 0,
        economy: 0,
        industry: 0,
        science: 0,
        economyCap: 4 + Math.floor(rng() * 4),
        industryCap: 3 + Math.floor(rng() * 4),
        scienceCap: 3 + Math.floor(rng() * 4),
        gate: false,
        homeworld: false,
        invaderOwnerId: null,
        invaderShips: 0
      });
    }
    return stars;
  }

  function tooClose(stars, x, y, z, minDistance) {
    var i;
    for (i = 0; i < stars.length; i += 1) {
      if (distanceToPoint(stars[i], { x: x, y: y, z: z }) < minDistance) {
        return true;
      }
    }
    return false;
  }

  function assignHomeworlds(state) {
    var quadrants = [
      { x: -240, z: -240 },
      { x: 240, z: -240 },
      { x: -240, z: 240 },
      { x: 240, z: 240 }
    ];
    var i;
    for (i = 0; i < state.players.length; i += 1) {
      var chosen = findClosestUnclaimedStar(state.stars, quadrants[i].x, quadrants[i].z);
      chosen.ownerId = i;
      chosen.homeworld = true;
      chosen.economy = 3;
      chosen.industry = 3;
      chosen.science = 2;
      chosen.economyCap = Math.max(chosen.economyCap, 7);
      chosen.industryCap = Math.max(chosen.industryCap, 7);
      chosen.scienceCap = Math.max(chosen.scienceCap, 6);
      chosen.ships = 34;
      chosen.gate = true;
      state.players[i].homeStarId = chosen.id;
    }
  }

  function findClosestUnclaimedStar(stars, x, z) {
    var best = null;
    var bestDistance = Infinity;
    var i;
    for (i = 0; i < stars.length; i += 1) {
      if (stars[i].ownerId !== null) {
        continue;
      }
      var dx = stars[i].x - x;
      var dz = stars[i].z - z;
      var distance = Math.sqrt(dx * dx + dz * dz);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = stars[i];
      }
    }
    return best;
  }

  function seedNeutralStars(rng, state) {
    var i;
    for (i = 0; i < state.stars.length; i += 1) {
      var star = state.stars[i];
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
    var links = [];
    var taken = {};
    var i;
    var a;
    var b;
    for (i = 0; i < 3; i += 1) {
      var first = null;
      var second = null;
      var longest = 0;
      for (a = 0; a < stars.length; a += 1) {
        if (taken[a]) {
          continue;
        }
        for (b = a + 1; b < stars.length; b += 1) {
          if (taken[b]) {
            continue;
          }
          var distance = distanceBetweenStars(stars[a], stars[b]);
          if (distance > longest && rng() > 0.42) {
            longest = distance;
            first = a;
            second = b;
          }
        }
      }
      if (first !== null && second !== null) {
        taken[first] = true;
        taken[second] = true;
        links.push({ a: first, b: second });
      }
    }
    return links;
  }

  function createStartingCarriers(state) {
    var carriers = [];
    var i;
    for (i = 0; i < state.players.length; i += 1) {
      carriers.push({
        id: state.nextCarrierId++,
        name: state.players[i].name.split(" ")[0] + " Spear",
        ownerId: i,
        ships: 8,
        dockedStarId: state.players[i].homeStarId,
        transit: null,
        route: []
      });
      getStar(state, state.players[i].homeStarId).ships -= 8;
    }
    return carriers;
  }

  function advanceGameHour() {
    var state = app.state;
    state.clockHours += 1;
    state.productionCountdown = PRODUCTION_CYCLE_HOURS - (state.clockHours % PRODUCTION_CYCLE_HOURS);
    if (state.productionCountdown === 0) {
      state.productionCountdown = PRODUCTION_CYCLE_HOURS;
    }
    advanceCarriers(state);
    resolveAllBattles(state);
    resolveResearchTick(state);

    if (state.clockHours % PRODUCTION_CYCLE_HOURS === 0) {
      resolveProductionCycle(state);
    }
    if (state.clockHours % AI_INTERVAL_HOURS === 0) {
      runAiTurn(state);
    }
    if (state.clockHours % AUTOSAVE_HOURS === 0) {
      saveGame(false);
    }

    recomputeCaches(state);
    ensureSelectionIsValid();
    evaluateVictory(state);
    app.ui.dirty = true;
  }

  function advanceCarriers(state) {
    var i;
    var arrivalsByStar = {};
    for (i = state.carriers.length - 1; i >= 0; i -= 1) {
      var carrier = state.carriers[i];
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

    Object.keys(arrivalsByStar).forEach(function (starId) {
      var star = getStar(state, Number(starId));
      var arrivals = arrivalsByStar[starId].slice();
      if (star.ownerId === null && star.ships <= 0 && dockedCarriersAtStar(state, star.id).length === 0) {
        arrivals.sort(function (a, b) {
          return a.transit.finalTickDistance - b.transit.finalTickDistance;
        });
      }
      arrivals.forEach(function (carrier) {
        arriveCarrier(state, carrier);
      });
      if (!starHasCombat(state, star)) {
        arrivals.forEach(function (carrier) {
          if (carrier.dockedStarId === star.id && carrier.route.length && star.ownerId === carrier.ownerId) {
            launchCarrierIfPossible(state, carrier);
          }
        });
      }
    });
  }

  function arriveCarrier(state, carrier) {
    var transit = carrier.transit;
    var destination = getStar(state, transit.toStarId);
    var arrivalOrder = normalizeWaypointOrder(transit.order);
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
      return;
    }
  }

  function claimNeutralStar(state, star, ownerId) {
    if (star.ownerId !== null) {
      return;
    }
    star.ownerId = ownerId;
    state.messages.unshift(makeMessage(state.clockHours, getPlayer(state, ownerId).name + " claimed " + star.name + "."));
  }

  function executeCarrierArrivalOrder(state, carrier, star, order) {
    var transfer = 0;
    var detail = "";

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

  function resolveAllBattles(state) {
    var i;
    for (i = 0; i < state.stars.length; i += 1) {
      if (starHasCombat(state, state.stars[i])) {
        resolveBattleAtStar(state, state.stars[i]);
      }
    }
  }

  function resolveBattleAtStar(state, star) {
    while (starHasCombat(state, star)) {
      if (star.ownerId === null) {
        var neutralOwners = presentOwnersAtStar(state, star);
        if (neutralOwners.length === 1) {
          claimNeutralStar(state, star, neutralOwners[0]);
          break;
        }
      }

      var defenders = defenderTeamOwners(state, star);
      var attackers = attackerTeamOwners(state, star, defenders);
      var defenderShips = teamShipsAtStar(state, star, defenders);
      var attackerShips = teamShipsAtStar(state, star, attackers);

      if (attackerShips <= 0) {
        break;
      }

      if (defenderShips <= 0) {
        captureStar(state, star, largestOwnerInTeam(state, star, attackers), 0);
        continue;
      }

      var defenderWeapons = bestWeaponsForTeam(state, defenders) + 1;
      var attackerWeapons = bestWeaponsForTeam(state, attackers);
      var battleStartText = "Combat at " + star.name + ": defenders (" + defenderShips + ", W" + defenderWeapons + ") vs attackers (" + attackerShips + ", W" + attackerWeapons + ").";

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
        var newOwner = largestOwnerInTeam(state, star, attackers);
        captureStar(state, star, newOwner, 0);
        state.messages.unshift(makeMessage(state.clockHours, battleStartText + " Attackers won."));
      } else {
        state.messages.unshift(makeMessage(state.clockHours, battleStartText + " Defenders won."));
        break;
      }
    }
  }

  function starHasCombat(state, star) {
    if (star.ownerId === null) {
      return presentOwnersAtStar(state, star).length > 1;
    }
    var defenders = defenderTeamOwners(state, star);
    var attackers = attackerTeamOwners(state, star, defenders);
    return attackers.length > 0 && teamShipsAtStar(state, star, attackers) > 0;
  }

  function presentOwnersAtStar(state, star) {
    var owners = {};
    if (star.ownerId !== null && star.ships > 0) {
      owners[star.ownerId] = true;
    }
    dockedCarriersAtStar(state, star.id).forEach(function (carrier) {
      if (carrier.ships > 0) {
        owners[carrier.ownerId] = true;
      }
    });
    return Object.keys(owners).map(function (ownerId) {
      return Number(ownerId);
    });
  }

  function defenderTeamOwners(state, star) {
    var owners = presentOwnersAtStar(state, star);
    if (star.ownerId === null) {
      return [];
    }
    return owners.filter(function (ownerId) {
      return ownerId === star.ownerId || areAllied(state, ownerId, star.ownerId);
    });
  }

  function attackerTeamOwners(state, star, defenders) {
    var defenderSet = {};
    defenders.forEach(function (ownerId) {
      defenderSet[ownerId] = true;
    });
    return presentOwnersAtStar(state, star).filter(function (ownerId) {
      return !defenderSet[ownerId];
    });
  }

  function teamShipsAtStar(state, star, ownerIds) {
    return ownerIds.reduce(function (sum, ownerId) {
      return sum + shipsForOwnerAtStar(state, star, ownerId);
    }, 0);
  }

  function shipsForOwnerAtStar(state, star, ownerId) {
    var total = 0;
    if (star.ownerId === ownerId) {
      total += star.ships;
    }
    total += dockedCarrierShipsAtStar(state, star.id, ownerId);
    return total;
  }

  function bestWeaponsForTeam(state, ownerIds) {
    return ownerIds.reduce(function (best, ownerId) {
      return Math.max(best, getPlayer(state, ownerId).tech.weapons);
    }, 0);
  }

  function largestOwnerInTeam(state, star, ownerIds) {
    var bestOwner = ownerIds[0];
    var bestShips = -1;
    ownerIds.forEach(function (ownerId) {
      var ships = shipsForOwnerAtStar(state, star, ownerId);
      if (ships > bestShips) {
        bestOwner = ownerId;
        bestShips = ships;
      }
    });
    return bestOwner;
  }

  function applyDamageToTeam(state, star, ownerIds, damage) {
    var entities = teamEntitiesAtStar(state, star, ownerIds);
    var index = 0;
    while (damage > 0 && entities.length > 0) {
      var entity = entities[index % entities.length];
      applyDamageToEntity(state, star, entity, 1);
      damage -= 1;
      entities = entities.filter(function (candidate) {
        return entityShipCount(state, star, candidate) > 0;
      });
      index += 1;
    }
  }

  function teamEntitiesAtStar(state, star, ownerIds) {
    var ownerSet = {};
    ownerIds.forEach(function (ownerId) {
      ownerSet[ownerId] = true;
    });

    var entities = [];
    if (star.ownerId !== null && ownerSet[star.ownerId] && star.ships > 0) {
      entities.push({ type: "star" });
    }
    dockedCarriersAtStar(state, star.id).forEach(function (carrier) {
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
    var carrier = getCarrier(state, entity.id);
    return carrier ? carrier.ships : 0;
  }

  function applyDamageToEntity(state, star, entity, damage) {
    if (entity.type === "star") {
      star.ships = Math.max(0, star.ships - damage);
      return;
    }

    var carrier = getCarrier(state, entity.id);
    if (!carrier) {
      return;
    }
    carrier.ships = Math.max(0, carrier.ships - damage);
    if (carrier.ships <= 0) {
      destroyCarrier(state, carrier.id, carrier.name + " was destroyed at " + star.name + ".");
    }
  }

  function captureStar(state, star, ownerId, survivingShips) {
    var previousOwner = star.ownerId;
    clearDockedCarriersForOwner(state, star.id, previousOwner);
    if (previousOwner !== null && previousOwner !== ownerId) {
      var salvage = star.economy * 10;
      getPlayer(state, ownerId).credits += salvage;
      star.economy = 0;
      adjustTrust(state, previousOwner, ownerId, -0.16);
      if (salvage > 0) {
        state.messages.unshift(makeMessage(state.clockHours, getPlayer(state, ownerId).name + " salvaged " + salvage + " credits from " + star.name + "."));
      }
    }
    star.ownerId = ownerId;
    star.ships = Math.max(0, survivingShips);
    star.invaderOwnerId = null;
    star.invaderShips = 0;
    state.messages.unshift(makeMessage(state.clockHours, getPlayer(state, ownerId).name + " captured " + star.name + "."));
  }

  function resolveProductionCycle(state) {
    var i;
    var s;
    for (i = 0; i < state.players.length; i += 1) {
      var player = state.players[i];
      if (player.defeated) {
        continue;
      }
      var stars = ownedStarsFor(state, player.id);
      if (!stars.length) {
        player.defeated = true;
        continue;
      }
      var economy = 0;
      for (s = 0; s < stars.length; s += 1) {
        economy += stars[s].economy;
        stars[s].ships += stars[s].industry * (2 + player.tech.manufacturing);
      }
      player.credits += economy * (6 + player.tech.banking * 2);
    }
    state.messages.unshift(makeMessage(state.clockHours, "Production cycle resolved across the galaxy."));
  }

  function resolveResearchTick(state) {
    var i;
    for (i = 0; i < state.players.length; i += 1) {
      var player = state.players[i];
      if (player.defeated) {
        continue;
      }
      var stats = computePlayerStats(state, player.id);
      if (!stats.stars) {
        continue;
      }
      grantResearch(state, player, researchProducedPerTick(player, stats));
    }
  }

  function grantResearch(state, player, amount) {
    if (amount <= 0) {
      return;
    }
    player.researchProgress += amount;
    while (true) {
      var focus = player.researchFocus;
      var cost = researchCost(player.tech[focus]);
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

  function runAiTurn(state) {
    var i;
    for (i = 0; i < state.players.length; i += 1) {
      var ai = state.players[i];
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
    var lowest = TECHS[0].id;
    var i;
    for (i = 1; i < TECHS.length; i += 1) {
      if (player.tech[TECHS[i].id] < player.tech[lowest]) {
        lowest = TECHS[i].id;
      }
    }
    player.researchFocus = lowest;
    player.queuedResearchFocus = null;
  }

  function setResearchFocus(player, techId) {
    if (!isValidTechId(techId)) {
      return;
    }
    player.researchFocus = techId;
    if (player.queuedResearchFocus === techId) {
      player.queuedResearchFocus = null;
    }
  }

  function queueResearchFocus(player, techId) {
    if (!isValidTechId(techId) || techId === player.researchFocus) {
      return;
    }
    player.queuedResearchFocus = techId;
  }

  function clearResearchQueue(player, techId) {
    if (!techId || player.queuedResearchFocus === techId) {
      player.queuedResearchFocus = null;
    }
  }

  function aiDiplomacy(state, ai) {
    var aiPower = computePower(state, ai.id);
    var i;
    for (i = 0; i < state.players.length; i += 1) {
      if (i === ai.id || state.players[i].defeated) {
        continue;
      }
      var relation = ai.relations[i];
      var otherPower = computePower(state, i);
      if (relation === "war" && aiPower < otherPower * 0.8 && randomFromState(state) > 0.6) {
        setSymmetricRelation(state, ai.id, i, "truce");
      } else if (relation === "neutral" && aiPower > otherPower * 1.15 && randomFromState(state) > 0.7) {
        setSymmetricRelation(state, ai.id, i, "war");
      } else if (relation === "neutral" && aiPower < otherPower * 0.7 && randomFromState(state) > 0.76) {
        setSymmetricRelation(state, ai.id, i, "alliance");
      }
    }
  }

  function aiSpend(state, ai) {
    var stars = ownedStarsFor(state, ai.id).slice().sort(function (a, b) {
      return (a.ships + a.industry * 2) - (b.ships + b.industry * 2);
    });
    var i;
    for (i = 0; i < stars.length; i += 1) {
      var star = stars[i];
      if (ai.credits >= gateCost(star) && !star.gate && star.industry >= 2 && randomFromState(state) > 0.64) {
        ai.credits -= gateCost(star);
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
      if (ai.credits >= carrierCost(state, star) && countCarriersDockedAt(state, star.id, ai.id) < 1 && randomFromState(state) > 0.62) {
        ai.credits -= carrierCost(state, star);
        createCarrierAtStar(state, ai.id, star.id);
      }
    }
  }

  function aiMoveCarriers(state, ai) {
    var carriers = carriersForOwner(state, ai.id);
    var i;
    for (i = 0; i < carriers.length; i += 1) {
      var carrier = carriers[i];
      if (carrier.transit || carrier.route.length) {
        continue;
      }
      var docked = carrier.dockedStarId !== null ? getStar(state, carrier.dockedStarId) : null;
      if (!docked || docked.ownerId !== ai.id) {
        continue;
      }
      if (carrier.ships < 10 && docked.ships > 10) {
        var drawn = Math.min(docked.ships - 5, 10 - carrier.ships);
        if (drawn > 0) {
          docked.ships -= drawn;
          carrier.ships += drawn;
        }
      }
      if (carrier.ships <= 0) {
        continue;
      }
      var target = chooseAiTarget(state, ai.id, docked.id);
      if (target) {
        carrier.route.push(createWaypoint(target.id, defaultWaypointOrder()));
        launchCarrierIfPossible(state, carrier);
      }
    }
  }

  function chooseAiTarget(state, aiId, originId) {
    var origin = getStar(state, originId);
    var best = null;
    var bestScore = -Infinity;
    var i;
    for (i = 0; i < state.stars.length; i += 1) {
      var target = state.stars[i];
      if (target.id === origin.id || !canTravelDirect(state, aiId, origin.id, target.id)) {
        continue;
      }
      var score = 0;
      if (target.ownerId === null) {
        score += 24 + target.economyCap + target.industryCap + target.scienceCap - target.ships * 1.5;
      } else if (target.ownerId !== aiId && isHostile(state, aiId, target.ownerId)) {
        score += 14 + target.industry * 3 + target.economy * 2 - target.ships * 1.2;
      } else {
        score += 4 - target.ships * 0.4;
      }
      score -= travelHours(state, aiId, origin.id, target.id) * 0.65;
      if (score > bestScore) {
        bestScore = score;
        best = target;
      }
    }
    return bestScore > 4 ? best : null;
  }

  function recomputeCaches(state) {
    state.visibility = computeVisibility(state, HUMAN_PLAYER_ID);
    var i;
    for (i = 0; i < state.players.length; i += 1) {
      state.players[i].stats = computePlayerStats(state, i);
    }
  }

  function computeVisibility(state, playerId) {
    var player = getPlayer(state, playerId);
    var range = scanningRange(player);
    var visible = {};
    var owned = ownedStarsFor(state, playerId);
    var carriers = carriersForOwner(state, playerId);
    var i;
    var s;

    for (i = 0; i < owned.length; i += 1) {
      visible[owned[i].id] = true;
      for (s = 0; s < state.stars.length; s += 1) {
        if (distanceBetweenStars(owned[i], state.stars[s]) <= range) {
          visible[state.stars[s].id] = true;
        }
      }
    }

    for (i = 0; i < carriers.length; i += 1) {
      var point = carrierWorldPosition(state, carriers[i]);
      for (s = 0; s < state.stars.length; s += 1) {
        if (distanceToPoint(state.stars[s], point) <= range) {
          visible[state.stars[s].id] = true;
        }
      }
    }

    return visible;
  }

  function evaluateVictory(state) {
    var alive = [];
    var i;
    for (i = 0; i < state.players.length; i += 1) {
      state.players[i].defeated = ownedStarsFor(state, i).length === 0;
      if (!state.players[i].defeated) {
        alive.push(i);
      }
    }
    if (state.players[HUMAN_PLAYER_ID].defeated) {
      state.paused = true;
      state.running = false;
      showToast("Your empire has fallen. Start a new campaign to try again.");
    } else if (alive.length === 1 && alive[0] === HUMAN_PLAYER_ID) {
      state.paused = true;
      state.running = false;
      showToast("Victory. Orion's Reach is yours.");
    }
  }

  function renderHud() {
    var focusSnapshot = captureFocusedField();
    var state = app.state;
    var human = getPlayer(state, HUMAN_PLAYER_ID);
    var freezeSelection = !app.ui.forceSelectionRender && shouldFreezeSelectionRender(focusSnapshot);
    app.dom.clockLabel.textContent = formatClock(state.clockHours);
    app.dom.creditsLabel.textContent = String(human.credits);
    app.dom.researchLabel.textContent = describeResearchStatus(human);
    app.dom.pauseBtn.textContent = state.paused ? "Resume" : "Pause";
    updateSpeedButtons();
    renderEmpireSummary();
    renderOwnedLists();
    if (!freezeSelection) {
      renderSelection();
    }
    renderTabs();
    app.dom.waypointBanner.classList.toggle("hidden", app.ui.routeModeCarrierId === null);
    app.dom.helpOverlay.classList.toggle("hidden", !app.ui.overlayHelpOpen);
    app.dom.helpOverlay.setAttribute("aria-hidden", app.ui.overlayHelpOpen ? "false" : "true");
    renderStatsOverlay();
    app.ui.forceSelectionRender = false;
    restoreFocusedField(focusSnapshot);
  }

  function updateSpeedButtons() {
    var buttons = document.querySelectorAll(".speed-btn");
    var i;
    for (i = 0; i < buttons.length; i += 1) {
      buttons[i].classList.toggle("active", Number(buttons[i].dataset.speed) === app.state.speed);
    }
  }

  function captureFocusedField() {
    var active = document.activeElement;
    if (!active || !active.id) {
      return null;
    }
    if (active.tagName !== "INPUT" && active.tagName !== "SELECT" && active.tagName !== "TEXTAREA") {
      return null;
    }

    return {
      id: active.id,
      value: active.value,
      start: typeof active.selectionStart === "number" ? active.selectionStart : null,
      end: typeof active.selectionEnd === "number" ? active.selectionEnd : null,
      withinSelection: app.dom.selectionContent.contains(active),
      selectionKey: selectionStateKey(app.state.selection)
    };
  }

  function restoreFocusedField(snapshot) {
    if (!snapshot) {
      return;
    }

    var field = document.getElementById(snapshot.id);
    if (!field) {
      return;
    }

    if (document.activeElement !== field && snapshot.value !== undefined) {
      field.value = snapshot.value;
    }
    if (document.activeElement !== field && typeof field.focus === "function") {
      field.focus({ preventScroll: true });
    }
    if (document.activeElement !== field) {
      return;
    }
    if (typeof field.setSelectionRange === "function" && snapshot.start !== null && snapshot.end !== null) {
      try {
        field.setSelectionRange(snapshot.start, snapshot.end);
      } catch (error) {
        // Number inputs can reject selection ranges in some browsers.
      }
    }
  }

  function shouldFreezeSelectionRender(snapshot) {
    if (!snapshot || !snapshot.withinSelection) {
      return false;
    }
    if (selectionStateKey(app.state.selection) !== snapshot.selectionKey) {
      return false;
    }
    return !!document.getElementById(snapshot.id);
  }

  function selectionStateKey(selection) {
    if (!selection) {
      return "none";
    }
    return selection.type + ":" + selection.id;
  }

  function renderEmpireSummary() {
    var stats = app.state.players[HUMAN_PLAYER_ID].stats;
    app.dom.empireSummary.innerHTML = [
      metricCard("Stars", stats.stars),
      metricCard("Ships", stats.ships),
      metricCard("Carriers", stats.carriers),
      metricCard("Income", stats.economy + " econ"),
      metricCard("Industry", stats.industry),
      metricCard("Science", stats.science),
      metricCard("Production", app.state.productionCountdown + "h"),
      metricCard("Power", computePower(app.state, HUMAN_PLAYER_ID))
    ].join("");
  }

  function metricCard(label, value) {
    return '<div class="summary-card"><span class="mini-label">' + escapeHtml(label) + '</span><strong>' + escapeHtml(String(value)) + "</strong></div>";
  }

  function renderOwnedLists() {
    var stars = ownedStarsFor(app.state, HUMAN_PLAYER_ID).slice().sort(function (a, b) {
      return a.name.localeCompare(b.name);
    });
    var carriers = carriersForOwner(app.state, HUMAN_PLAYER_ID).slice().sort(function (a, b) {
      return a.name.localeCompare(b.name);
    });

    app.dom.ownedStarCount.textContent = String(stars.length);
    app.dom.carrierCount.textContent = String(carriers.length);

    app.dom.ownedStarsList.innerHTML = stars.map(function (star) {
      var localStrength = totalDefendingShipsAtStar(app.state, star);
      return '<button class="list-btn" data-action="select-star" data-id="' + star.id + '">' +
        "<strong>" + escapeHtml(star.name) + '</strong>' +
        '<span class="meta">' + localStrength + " strength - E" + star.economy + " I" + star.industry + " S" + star.science + "</span>" +
        "</button>";
    }).join("");

    app.dom.carrierList.innerHTML = carriers.map(function (carrier) {
      return '<button class="list-btn" data-action="select-carrier" data-id="' + carrier.id + '">' +
        "<strong>" + escapeHtml(carrier.name) + '</strong>' +
        '<span class="meta">' + carrier.ships + " ships - " + escapeHtml(describeCarrierLocation(app.state, carrier)) + "</span>" +
        "</button>";
    }).join("");
  }

  function renderSelection() {
    if (!app.state.selection) {
      app.dom.selectionContent.innerHTML = '<div class="selection-card"><strong class="selection-title">No selection</strong><div class="selection-meta">Tap a star or carrier on the map to inspect it.</div></div>';
      return;
    }
    if (app.state.selection.type === "star") {
      app.dom.selectionContent.innerHTML = renderStarSelection(getStar(app.state, app.state.selection.id));
    } else {
      app.dom.selectionContent.innerHTML = renderCarrierSelection(getCarrier(app.state, app.state.selection.id));
    }
  }

  function renderStarSelection(star) {
    var owner = star.ownerId !== null ? getPlayer(app.state, star.ownerId) : null;
    var canManage = star.ownerId === HUMAN_PLAYER_ID;
    var dockedCarriers = app.state.carriers.filter(function (carrier) {
      return carrier.dockedStarId === star.id;
    });
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    var actions = "";
    if (canManage) {
      actions = [
        actionButton("upgrade-star", "Economy +" + upgradeCost(star, "economy", human), { id: star.id, field: "economy" }, canUpgradeStar(human, star, "economy")),
        actionButton("upgrade-star", "Industry +" + upgradeCost(star, "industry", human), { id: star.id, field: "industry" }, canUpgradeStar(human, star, "industry")),
        actionButton("upgrade-star", "Science +" + upgradeCost(star, "science", human), { id: star.id, field: "science" }, canUpgradeStar(human, star, "science")),
        actionButton("build-gate", star.gate ? "Gate Online" : "Warp Gate " + gateCost(star), { id: star.id }, !star.gate),
        actionButton("build-carrier", "New Carrier " + carrierCost(app.state, star), { id: star.id }, true)
      ].join("");
    }

    return [
      '<div class="selection-card">',
      '<div class="selection-title">' + escapeHtml(star.name) + '</div>',
      '<div class="selection-meta">' + (owner ? escapeHtml(owner.name) : "Unclaimed") + (star.gate ? " - Warp gate" : " - No gate") + '</div>',
      '<div class="metrics-grid">',
      metricBlock("Ships", totalDefendingShipsAtStar(app.state, star)),
      metricBlock("Owner", owner ? owner.name.split(" ")[0] : "Neutral"),
      metricBlock("Economy", star.economy),
      metricBlock("Industry", star.industry),
      metricBlock("Science", star.science),
      metricBlock("Conflict", describeStarConflict(app.state, star)),
      "</div>",
      canManage ? '<div class="action-grid">' + actions + "</div>" : "",
      dockedCarriers.length ? '<div class="mini-list"><span class="small-print">Docked carriers</span>' + dockedCarriers.map(function (carrier) {
        return '<button class="list-btn" data-action="select-carrier" data-id="' + carrier.id + '"><strong>' + escapeHtml(carrier.name) + '</strong><span class="meta">' + carrier.ships + " ships</span></button>";
      }).join("") + "</div>" : '<div class="selection-meta">No carriers docked here.</div>',
      "</div>"
    ].join("");
  }

  function renderCarrierSelection(carrier) {
    if (!carrier) {
      return "";
    }
    var owner = getPlayer(app.state, carrier.ownerId);
    var dockedStar = carrier.dockedStarId !== null ? getStar(app.state, carrier.dockedStarId) : null;
    var routeDraft = getRouteOrderDraft(carrier.id);
    var routeEntries = carrier.route.map(function (waypoint) {
      var star = getStar(app.state, getWaypointStarId(waypoint));
      var order = getWaypointOrder(waypoint);
      return {
        starId: getWaypointStarId(waypoint),
        name: star ? star.name : "Unknown Star",
        order: order
      };
    });

    return [
      '<div class="selection-card">',
      '<div class="selection-title">' + escapeHtml(carrier.name) + '</div>',
      '<div class="selection-meta">' + escapeHtml(owner.name) + " - " + escapeHtml(describeCarrierLocation(app.state, carrier)) + '</div>',
      '<div class="metrics-grid">',
      metricBlock("Ships", carrier.ships),
      metricBlock("Status", carrier.transit ? "In transit" : "Docked"),
      metricBlock("ETA", carrier.transit ? carrier.transit.hoursRemaining + "h" : "Ready"),
      metricBlock("Route", routeEntries.length ? routeEntries.length + " hops" : "None"),
      "</div>",
      carrier.ownerId === HUMAN_PLAYER_ID ? '<div class="action-grid">' +
        actionButton("transfer-ships", "+5 Ships", { id: carrier.id, amount: 5 }, !!dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID) +
        actionButton("transfer-ships", "-5 Ships", { id: carrier.id, amount: -5 }, !!dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID && carrier.ships > 0) +
        actionButton("toggle-route", app.ui.routeModeCarrierId === carrier.id ? "Stop Queue" : "Queue Route", { id: carrier.id }, !carrier.transit) +
        actionButton("launch-carrier", "Launch", { id: carrier.id }, !carrier.transit && carrier.route.length > 0) +
        actionButton("clear-route", "Clear Route", { id: carrier.id }, carrier.route.length > 0 || carrier.transit) +
        "</div>" : "",
      dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID ? [
        '<div class="selection-card">',
        '<strong class="selection-title">Transfer Control</strong>',
        '<div class="selection-meta">Set either side to an exact value and the ships will move automatically.</div>',
        '<div class="route-order-grid">',
        '<label class="field-stack"><span class="small-print">Carrier ships</span><input class="field-input" data-field="carrier-target" data-id="' + carrier.id + '" id="carrierTarget-' + carrier.id + '" type="number" min="0" step="1" value="' + carrier.ships + '"></label>',
        '<button class="action-btn primary" data-action="set-transfer-target" data-id="' + carrier.id + '" data-target="carrier">Set Carrier</button>',
        '<label class="field-stack"><span class="small-print">Planet ships</span><input class="field-input" data-field="star-target" data-id="' + carrier.id + '" id="starTarget-' + carrier.id + '" type="number" min="0" step="1" value="' + dockedStar.ships + '"></label>',
        '<button class="action-btn primary" data-action="set-transfer-target" data-id="' + carrier.id + '" data-target="star">Set Planet</button>',
        '<button class="action-btn primary" data-action="transfer-all" data-id="' + carrier.id + '" data-target="carrier">All to Carrier</button>',
        '<button class="action-btn primary" data-action="transfer-all" data-id="' + carrier.id + '" data-target="star">All to Planet</button>',
        "</div>",
        "</div>"
      ].join("") : "",
      carrier.ownerId === HUMAN_PLAYER_ID ? [
        '<div class="selection-card">',
        '<strong class="selection-title">New Waypoint Default</strong>',
        '<div class="selection-meta">While queue mode is active, each tapped star starts with this order. You can edit every queued waypoint below.</div>',
        '<div class="route-order-grid">',
        '<label class="field-stack"><span class="small-print">Action</span><select class="field-input" data-field="waypoint-order-type" data-id="' + carrier.id + '" id="waypointOrderType-' + carrier.id + '">' + renderWaypointOrderOptions(routeDraft.type) + '</select></label>',
        '<label class="field-stack"><span class="small-print">Amount</span><input class="field-input" data-field="waypoint-order-amount" data-id="' + carrier.id + '" id="waypointOrderAmount-' + carrier.id + '" type="number" min="0" step="1" value="' + routeDraft.amount + '"' + (waypointOrderUsesAmount(routeDraft.type) ? "" : " disabled") + "></label>",
        '<div class="selection-meta route-note">Use the amount field for specific drop, collect, and garrison orders.</div>',
        "</div>",
        "</div>"
      ].join("") : "",
      routeEntries.length ? '<div class="route-list"><span class="small-print">Queued waypoints</span>' + routeEntries.map(function (entry, index) {
        return [
          '<div class="selection-card route-waypoint-card">',
          '<div class="route-waypoint-header">',
          '<div><strong>' + (index + 1) + ". " + escapeHtml(entry.name) + '</strong><span class="selection-meta">' + escapeHtml(describeWaypointOrder(entry.order)) + '</span></div>',
          carrier.ownerId === HUMAN_PLAYER_ID ? '<button class="micro-btn" data-action="remove-waypoint" data-id="' + carrier.id + '" data-index="' + index + '">Remove</button>' : "",
          "</div>",
          carrier.ownerId === HUMAN_PLAYER_ID ? [
            '<div class="route-order-grid">',
            '<label class="field-stack"><span class="small-print">Action</span><select class="field-input" data-field="route-waypoint-type" data-id="' + carrier.id + '" data-index="' + index + '" id="routeWaypointType-' + carrier.id + '-' + index + '">' + renderWaypointOrderOptions(entry.order.type) + '</select></label>',
            '<label class="field-stack"><span class="small-print">Amount</span><input class="field-input" data-field="route-waypoint-amount" data-id="' + carrier.id + '" data-index="' + index + '" id="routeWaypointAmount-' + carrier.id + '-' + index + '" type="number" min="0" step="1" value="' + entry.order.amount + '"' + (waypointOrderUsesAmount(entry.order.type) ? "" : " disabled") + "></label>",
            '<div class="selection-meta route-note">Waypoint ' + (index + 1) + " is set to " + escapeHtml(describeWaypointOrder(entry.order)) + ".</div>",
            "</div>"
          ].join("") : "",
          "</div>"
        ].join("");
      }).join("") + "</div>" : '<div class="selection-meta">No queued waypoints.</div>',
      dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID ? '<div class="selection-meta">Docked at ' + escapeHtml(dockedStar.name) + ". Transfer ships, set a waypoint order, then queue the route.</div>" : "",
      "</div>"
    ].join("");
  }

  function renderStatsOverlay() {
    app.dom.statsOverlay.classList.toggle("hidden", !app.ui.overlayStatsOpen);
    app.dom.statsOverlay.setAttribute("aria-hidden", app.ui.overlayStatsOpen ? "false" : "true");
    if (!app.ui.overlayStatsOpen) {
      return;
    }

    app.dom.statsContent.innerHTML = renderEmpireStatsPopup();
  }

  function renderEmpireStatsPopup() {
    var alive = app.state.players.filter(function (player) {
      return !player.defeated;
    }).length;

    return [
      '<div class="stats-overview-grid">',
      intelCard("Galactic Time", formatClock(app.state.clockHours)),
      intelCard("Next Production", app.state.productionCountdown + "h"),
      intelCard("Empires Active", alive + " / " + app.state.players.length),
      "</div>",
      '<div class="stats-empire-grid">' + app.state.players.slice().sort(function (a, b) {
        return computePower(app.state, b.id) - computePower(app.state, a.id);
      }).map(function (player) {
        return renderEmpireStatsCard(player);
      }).join("") + "</div>"
    ].join("");
  }

  function renderEmpireStatsCard(player) {
    var stats = player.stats || computePlayerStats(app.state, player.id);
    var creditsCycle = economyIncomePerCycle(player, stats);
    var shipsCycle = shipsProducedPerCycle(player, stats);
    var researchCycle = researchProducedPerCycle(player, stats);
    var researchTick = researchProducedPerTick(player, stats);
    return [
      '<div class="selection-card empire-stats-card">',
      '<div class="empire-stats-header">',
      '<div class="empire-stats-title"><span class="empire-color-chip" style="background:' + escapeHtml(player.color) + '; box-shadow: 0 0 0 1px ' + escapeHtml(hexToRgba(player.color, 0.32)) + ';"></span><div><strong>' + escapeHtml(player.name) + '</strong><span class="selection-meta">' + (player.defeated ? "Defeated" : "Operational") + " - " + escapeHtml(describeResearchPlan(player)) + '</span></div></div>',
      '<span class="pill-tag">' + computePower(app.state, player.id) + " pts</span>",
      "</div>",
      '<div class="metrics-grid">',
      metricBlock("Stars", stats.stars),
      metricBlock("Ships", stats.ships),
      metricBlock("Carriers", stats.carriers),
      metricBlock("Economy", stats.economy),
      metricBlock("Industry", stats.industry),
      metricBlock("Science", stats.science),
      "</div>",
      '<div class="stats-line-list">',
      statsLine("Credits", formatRate(creditsCycle / PRODUCTION_CYCLE_HOURS) + " / tick", creditsCycle + " / cycle"),
      statsLine("Ships", formatRate(shipsCycle / PRODUCTION_CYCLE_HOURS) + " / tick", shipsCycle + " / cycle"),
      statsLine("Research", formatRate(researchTick) + " / tick", formatRate(researchCycle) + " / cycle"),
      statsLine("Research Progress", formatResearchProgress(player.researchProgress) + " / " + researchCost(player.tech[player.researchFocus]), "Toward " + titleCase(player.researchFocus)),
      "</div>",
      '<div class="tech-pill-row">' + TECHS.map(function (tech) {
        return '<span class="pill-tag">' + tech.name.charAt(0) + String(player.tech[tech.id]) + "</span>";
      }).join("") + "</div>",
      "</div>"
    ].join("");
  }

  function renderTabs() {
    var buttons = app.dom.tabStrip.querySelectorAll(".tab-btn");
    var i;
    for (i = 0; i < buttons.length; i += 1) {
      buttons[i].classList.toggle("active", buttons[i].dataset.tab === app.ui.activeTab);
    }

    if (app.ui.activeTab === "overview") {
      renderOverviewTab();
    } else if (app.ui.activeTab === "tech") {
      renderTechTab();
    } else if (app.ui.activeTab === "diplomacy") {
      renderDiplomacyTab();
    } else if (app.ui.activeTab === "intel") {
      renderIntelTab();
    } else {
      renderLogTab();
    }
  }

  function renderOverviewTab() {
    var humanStats = app.state.players[HUMAN_PLAYER_ID].stats;
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    app.dom.tabContent.innerHTML = [
      '<div class="intel-grid">' +
        intelCard("Production", app.state.productionCountdown + "h to next cycle") +
        intelCard("Research", describeResearchPlan(human)) +
        intelCard("Range", hyperspaceRange(getPlayer(app.state, HUMAN_PLAYER_ID))) +
        intelCard("Scan", scanningRange(getPlayer(app.state, HUMAN_PLAYER_ID))) +
      "</div>",
      '<div class="selection-card"><strong class="selection-title">Situation</strong><div class="selection-meta">You control ' + humanStats.stars + " stars with " + humanStats.ships + " ships total. Expand into neutral systems, protect your gate network, and keep research rolling every hour.</div></div>",
      '<div class="selection-card"><strong class="selection-title">Recent Orders</strong>' +
        app.state.messages.slice(0, 4).map(function (entry) {
          return '<div class="log-entry"><div class="log-time">' + escapeHtml(formatClock(entry.hour)) + "</div><div>" + escapeHtml(entry.text) + "</div></div>";
        }).join("") +
      "</div>"
    ].join("");
  }

  function renderTechTab() {
    var player = getPlayer(app.state, HUMAN_PLAYER_ID);
    var stats = player.stats || computePlayerStats(app.state, HUMAN_PLAYER_ID);
    var researchPerTick = researchProducedPerTick(player, stats);
    var researchPerCycle = researchProducedPerCycle(player, stats);
    app.dom.tabContent.innerHTML = [
      '<div class="selection-card"><strong class="selection-title">Research Control</strong><div class="selection-meta">Active: ' + escapeHtml(titleCase(player.researchFocus)) + ' - Next queued: ' + escapeHtml(player.queuedResearchFocus ? titleCase(player.queuedResearchFocus) : "None") + '</div><div class="selection-meta">Rate: ' + escapeHtml(formatRate(researchPerTick)) + ' / tick - ' + escapeHtml(formatRate(researchPerCycle)) + ' / cycle</div></div>',
      TECHS.map(function (tech) {
      var level = player.tech[tech.id];
      var focus = player.researchFocus === tech.id;
      var queued = player.queuedResearchFocus === tech.id;
      var cost = researchCost(level);
      var progress = focus ? Math.min(100, Math.round(player.researchProgress / cost * 100)) : 0;
      var status = focus ? "Active research" : queued ? "Queued next" : "Next cost " + cost;
      var queueAction = "";
      if (!focus) {
        queueAction = queued
          ? '<button class="action-btn" data-action="clear-research-queue" data-tech="' + tech.id + '">Clear Queue</button>'
          : '<button class="action-btn" data-action="queue-research" data-tech="' + tech.id + '">Queue Next</button>';
      }
      return '<div class="tech-row"><strong>' + escapeHtml(tech.name) + " - L" + level + '</strong><div class="selection-meta">' + escapeHtml(tech.description) + '</div>' +
        (focus ? '<div class="progress-track"><div class="progress-fill" style="width:' + progress + '%"></div></div>' : "") +
        '<div class="tech-actions"><span class="pill-tag">' + status + '</span><button class="action-btn ' + (focus ? "" : "primary") + '" data-action="set-research" data-tech="' + tech.id + '"' + (focus ? " disabled" : "") + '>' + (focus ? "Researching" : "Focus Now") + "</button>" + queueAction + "</div></div>";
      }).join("")
    ].join("");
  }

  function renderDiplomacyTab() {
    var cards = [];
    var i;
    for (i = 0; i < app.state.players.length; i += 1) {
      if (i === HUMAN_PLAYER_ID) {
        continue;
      }
      var other = getPlayer(app.state, i);
      var relationKey = getPlayer(app.state, HUMAN_PLAYER_ID).relations[i];
      var relation = RELATIONS[relationKey];
      cards.push(
        '<div class="diplomacy-card"><strong>' + escapeHtml(other.name) + '</strong>' +
        '<div class="diplomacy-meta">Power ' + computePower(app.state, i) + " - Trust " + Math.round(getPlayer(app.state, HUMAN_PLAYER_ID).trust[i] * 100) + '%</div>' +
        '<div class="diplomacy-actions"><span class="relation-pill" style="border-color:' + relation.color + "; color:" + relation.color + '">' + relation.name + "</span>" +
        actionButton("set-relation", "War", { id: i, relation: "war" }, relationKey !== "war") +
        actionButton("set-relation", "Truce", { id: i, relation: "truce" }, relationKey !== "truce") +
        actionButton("set-relation", "Alliance", { id: i, relation: "alliance" }, relationKey !== "alliance") +
        actionButton("send-credits", "Gift 25", { id: i }, true) +
        actionButton("share-tech", "Share Tech", { id: i }, relationKey === "alliance") +
        "</div></div>"
      );
    }
    app.dom.tabContent.innerHTML = cards.join("");
  }

  function renderIntelTab() {
    app.dom.tabContent.innerHTML = [
      '<div class="selection-card"><strong class="selection-title">Empire Ledger</strong><div class="selection-meta">This board tracks total stars, fleets, carriers, and approximate military strength for every surviving empire.</div></div>',
      app.state.players.map(function (player) {
        return '<div class="table-like">' +
          '<div class="table-cell"><strong>' + escapeHtml(player.name) + '</strong><div class="small-print">' + escapeHtml(titleCase(player.researchFocus)) + "</div></div>" +
          '<div class="table-cell">Stars<br><strong>' + player.stats.stars + "</strong></div>" +
          '<div class="table-cell">Ships<br><strong>' + player.stats.ships + "</strong></div>" +
          '<div class="table-cell">Carriers<br><strong>' + player.stats.carriers + "</strong></div>" +
          '<div class="table-cell">Power<br><strong>' + computePower(app.state, player.id) + "</strong></div>" +
        "</div>";
      }).join("")
    ].join("");
  }

  function renderLogTab() {
    app.dom.tabContent.innerHTML = app.state.messages.slice(0, 16).map(function (entry) {
      return '<div class="log-entry"><div class="log-time">' + escapeHtml(formatClock(entry.hour)) + "</div><div>" + escapeHtml(entry.text) + "</div></div>";
    }).join("");
  }

  function renderScene() {
    var ctx = app.ctx;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    drawBackground(ctx);
    app.ui.hitTargets = [];
    var camera = cameraState();
    drawGalaxyRings(ctx, camera);
    drawWormholes(ctx, camera);
    drawRoutes(ctx, camera);
    drawStars(ctx, camera);
    drawCarriers(ctx, camera);
    drawSelectionHints(ctx, camera);
  }

  function drawBackground(ctx) {
    var gradient = ctx.createLinearGradient(0, 0, 0, window.innerHeight);
    gradient.addColorStop(0, "#06101c");
    gradient.addColorStop(0.5, "#0a1423");
    gradient.addColorStop(1, "#04070d");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
    var i;
    for (i = 0; i < app.ui.backgroundStars.length; i += 1) {
      var star = app.ui.backgroundStars[i];
      ctx.globalAlpha = star.alpha;
      ctx.fillStyle = star.color;
      ctx.beginPath();
      ctx.arc(star.x * window.innerWidth, star.y * window.innerHeight, star.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawGalaxyRings(ctx, camera) {
    var r;
    for (r = 120; r <= 540; r += 120) {
      drawProjectedCircle(ctx, camera, { x: 0, y: 0, z: 0 }, r, "rgba(110, 180, 255, 0.08)");
    }
  }

  function drawWormholes(ctx, camera) {
    var i;
    ctx.save();
    ctx.setLineDash([6, 8]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255, 156, 222, 0.58)";
    for (i = 0; i < app.state.wormholes.length; i += 1) {
      var a = projectStar(camera, getStar(app.state, app.state.wormholes[i].a));
      var b = projectStar(camera, getStar(app.state, app.state.wormholes[i].b));
      if (!a || !b) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRoutes(ctx, camera) {
    var i;
    for (i = 0; i < app.state.carriers.length; i += 1) {
      var carrier = app.state.carriers[i];
      if (carrier.ownerId !== HUMAN_PLAYER_ID) {
        continue;
      }
      var points = carrierRouteWorldPoints(app.state, carrier);
      if (points.length < 2) {
        continue;
      }
      ctx.save();
      ctx.strokeStyle = "rgba(158, 247, 211, 0.28)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      var started = false;
      var p;
      for (p = 0; p < points.length; p += 1) {
        var projected = projectPoint(camera, points[p]);
        if (!projected) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(projected.x, projected.y);
          started = true;
        } else {
          ctx.lineTo(projected.x, projected.y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawStars(ctx, camera) {
    var projectedStars = app.state.stars.map(function (star) {
      return { star: star, projected: projectStar(camera, star) };
    }).filter(function (item) {
      return !!item.projected;
    }).sort(function (a, b) {
      return b.projected.depth - a.projected.depth;
    });

    projectedStars.forEach(function (item) {
      var star = item.star;
      var projected = item.projected;
      var visible = !!app.state.visibility[star.id];
      var owner = star.ownerId !== null ? getPlayer(app.state, star.ownerId) : null;
      var color = owner ? owner.color : "#90a2b7";
      var localStrength = totalDefendingShipsAtStar(app.state, star);
      var radius = Math.max(4, 5.2 + projected.scale * 0.42 + (star.homeworld ? 1.2 : 0));

      ctx.save();
      ctx.globalAlpha = visible ? 1 : 0.22;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      ctx.beginPath();
      ctx.moveTo(projected.x, projected.y);
      ctx.lineTo(projected.x, projected.y + 34 * Math.min(1.4, projected.scale * 0.03));
      ctx.stroke();

      var glow = ctx.createRadialGradient(projected.x, projected.y, 0, projected.x, projected.y, radius * 3.2);
      glow.addColorStop(0, hexToRgba(color, 0.82));
      glow.addColorStop(1, hexToRgba(color, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(projected.x, projected.y, radius * 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(projected.x, projected.y, radius, 0, Math.PI * 2);
      ctx.fill();

      if (isSelected("star", star.id)) {
        ctx.strokeStyle = "rgba(255,255,255,0.86)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(projected.x, projected.y, radius + 6, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (visible) {
        drawStarStrengthMeter(ctx, projected.x, projected.y + radius + 8, localStrength, color);
        ctx.fillStyle = "rgba(238, 247, 255, 0.9)";
        ctx.font = "12px 'Segoe UI'";
        ctx.fillText(star.name + " - " + localStrength, projected.x + radius + 8, projected.y - 8);
      }

      ctx.restore();
      app.ui.hitTargets.push({ type: "star", id: star.id, x: projected.x, y: projected.y, radius: radius + 12, depth: projected.depth });
    });
  }

  function drawStarStrengthMeter(ctx, x, y, ships, color) {
    var pips = Math.max(1, Math.min(5, Math.ceil(Math.sqrt(Math.max(0, ships)) / 3)));
    var pipWidth = 5;
    var gap = 3;
    var totalWidth = pips * pipWidth + Math.max(0, pips - 1) * gap;
    var startX = x - totalWidth / 2;
    var i;

    ctx.save();
    for (i = 0; i < pips; i += 1) {
      ctx.fillStyle = hexToRgba(color, 0.92 - i * 0.08);
      ctx.fillRect(startX + i * (pipWidth + gap), y, pipWidth, 3);
    }
    ctx.restore();
  }

  function drawCarriers(ctx, camera) {
    var entries = app.state.carriers.map(function (carrier) {
      return { carrier: carrier, projected: projectPoint(camera, carrierWorldPosition(app.state, carrier)) };
    }).filter(function (item) {
      return !!item.projected;
    }).sort(function (a, b) {
      return b.projected.depth - a.projected.depth;
    });

    entries.forEach(function (item) {
      var carrier = item.carrier;
      var projected = item.projected;
      var owner = getPlayer(app.state, carrier.ownerId);
      var size = 7 + Math.min(6, carrier.ships * 0.3);
      ctx.save();
      ctx.globalAlpha = carrier.ownerId === HUMAN_PLAYER_ID || isCarrierVisible(carrier) ? 0.96 : 0.14;
      ctx.translate(projected.x, projected.y);
      ctx.fillStyle = owner.color;
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.lineTo(size * 0.78, size * 0.8);
      ctx.lineTo(0, size * 0.35);
      ctx.lineTo(-size * 0.78, size * 0.8);
      ctx.closePath();
      ctx.fill();
      if (isSelected("carrier", carrier.id)) {
        ctx.strokeStyle = "rgba(255,255,255,0.92)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
      app.ui.hitTargets.push({ type: "carrier", id: carrier.id, x: projected.x, y: projected.y, radius: size + 8, depth: projected.depth });
    });
  }

  function drawSelectionHints(ctx, camera) {
    if (!app.state.selection) {
      return;
    }
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    if (app.state.selection.type === "star") {
      var star = getStar(app.state, app.state.selection.id);
      drawProjectedCircle(ctx, camera, star, scanningRange(human), "rgba(124, 217, 255, 0.12)");
      drawProjectedCircle(ctx, camera, star, hyperspaceRange(human), "rgba(158, 247, 211, 0.14)");
    } else {
      var carrier = getCarrier(app.state, app.state.selection.id);
      if (carrier && carrier.dockedStarId !== null) {
        drawProjectedCircle(ctx, camera, getStar(app.state, carrier.dockedStarId), hyperspaceRange(human), "rgba(255, 207, 138, 0.14)");
      }
    }
  }

  function drawProjectedCircle(ctx, camera, center, radius, strokeStyle) {
    ctx.save();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 1;
    ctx.beginPath();
    var started = false;
    var i;
    for (i = 0; i <= 48; i += 1) {
      var angle = i / 48 * Math.PI * 2;
      var projected = projectPoint(camera, {
        x: center.x + Math.cos(angle) * radius,
        y: center.y,
        z: center.z + Math.sin(angle) * radius
      });
      if (!projected) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(projected.x, projected.y);
        started = true;
      } else {
        ctx.lineTo(projected.x, projected.y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function cameraState() {
    var camera = app.ui.camera;
    var cp = Math.cos(camera.pitch);
    var eye = {
      x: camera.target.x + camera.distance * cp * Math.cos(camera.yaw),
      y: camera.target.y + camera.distance * Math.sin(camera.pitch),
      z: camera.target.z + camera.distance * cp * Math.sin(camera.yaw)
    };
    var forward = normalize({
      x: camera.target.x - eye.x,
      y: camera.target.y - eye.y,
      z: camera.target.z - eye.z
    });
    var right = normalize(cross(forward, { x: 0, y: 1, z: 0 }));
    var up = normalize(cross(right, forward));
    return {
      eye: eye,
      forward: forward,
      right: right,
      up: up,
      focal: Math.min(window.innerWidth, window.innerHeight) * 0.9
    };
  }

  function projectStar(camera, star) {
    return projectPoint(camera, { x: star.x, y: star.y, z: star.z });
  }

  function projectPoint(camera, point) {
    var relative = {
      x: point.x - camera.eye.x,
      y: point.y - camera.eye.y,
      z: point.z - camera.eye.z
    };
    var x = dot(relative, camera.right);
    var y = dot(relative, camera.up);
    var z = dot(relative, camera.forward);
    if (z <= 8) {
      return null;
    }
    var scale = camera.focal / z;
    return {
      x: window.innerWidth / 2 + x * scale,
      y: window.innerHeight / 2 - y * scale,
      depth: z,
      scale: scale
    };
  }

  function handleActionClick(event) {
    var button = event.target.closest("[data-action]");
    if (!button) {
      return;
    }
    var action = button.dataset.action;
    app.ui.forceSelectionRender = true;

    if (action === "toggle-pause") {
      app.state.paused = !app.state.paused;
    } else if (action === "set-speed") {
      app.state.speed = Number(button.dataset.speed);
      app.state.paused = false;
    } else if (action === "advance-24") {
      for (var i = 0; i < 24; i += 1) {
        advanceGameHour();
      }
    } else if (action === "save-game") {
      saveGame(true);
    } else if (action === "new-game") {
      if (window.confirm("Start a new campaign? The current autosave will be replaced.")) {
        app.state = normalizeGameState(createNewGame(Date.now()));
        app.ui.routeModeCarrierId = null;
        app.ui.routeOrderDrafts = {};
        app.ui.overlayStatsOpen = false;
        app.ui.overlayHelpOpen = true;
      }
    } else if (action === "open-help") {
      app.ui.overlayStatsOpen = false;
      app.ui.overlayHelpOpen = true;
    } else if (action === "close-help") {
      app.ui.overlayHelpOpen = false;
    } else if (action === "open-stats") {
      app.ui.overlayHelpOpen = false;
      app.ui.overlayStatsOpen = true;
    } else if (action === "close-stats") {
      app.ui.overlayStatsOpen = false;
    } else if (action === "set-tab") {
      app.ui.activeTab = button.dataset.tab;
    } else if (action === "select-star") {
      app.state.selection = { type: "star", id: Number(button.dataset.id) };
      centerOnWorld(getStar(app.state, Number(button.dataset.id)));
    } else if (action === "select-carrier") {
      app.state.selection = { type: "carrier", id: Number(button.dataset.id) };
      centerOnWorld(carrierWorldPosition(app.state, getCarrier(app.state, Number(button.dataset.id))));
    } else if (action === "clear-selection") {
      app.state.selection = null;
      app.ui.routeModeCarrierId = null;
    } else if (action === "center-selection") {
      centerCurrentSelection();
    } else if (action === "upgrade-star") {
      upgradeSelectedStar(Number(button.dataset.id), button.dataset.field);
    } else if (action === "build-gate") {
      buildGate(Number(button.dataset.id));
    } else if (action === "build-carrier") {
      buildCarrier(Number(button.dataset.id));
    } else if (action === "transfer-ships") {
      transferShips(Number(button.dataset.id), Number(button.dataset.amount));
    } else if (action === "set-transfer-target") {
      setTransferTarget(Number(button.dataset.id), button.dataset.target);
    } else if (action === "transfer-all") {
      transferAllShips(Number(button.dataset.id), button.dataset.target);
    } else if (action === "toggle-route") {
      var carrierId = Number(button.dataset.id);
      getRouteOrderDraft(carrierId);
      app.ui.routeModeCarrierId = app.ui.routeModeCarrierId === carrierId ? null : carrierId;
      app.state.selection = { type: "carrier", id: carrierId };
    } else if (action === "launch-carrier") {
      launchCarrierIfPossible(app.state, getCarrier(app.state, Number(button.dataset.id)));
    } else if (action === "clear-route") {
      clearCarrierRoute(Number(button.dataset.id));
    } else if (action === "remove-waypoint") {
      removeWaypoint(Number(button.dataset.id), Number(button.dataset.index));
    } else if (action === "set-research") {
      setResearchFocus(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
    } else if (action === "queue-research") {
      queueResearchFocus(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
    } else if (action === "clear-research-queue") {
      clearResearchQueue(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
    } else if (action === "set-relation") {
      humanSetRelation(Number(button.dataset.id), button.dataset.relation);
    } else if (action === "send-credits") {
      giftCredits(Number(button.dataset.id));
    } else if (action === "share-tech") {
      shareTech(Number(button.dataset.id));
    }

    app.ui.dirty = true;
  }

  function upgradeSelectedStar(starId, field) {
    var star = getStar(app.state, starId);
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    var cost = upgradeCost(star, field, human);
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
    app.state.messages.unshift(makeMessage(app.state.clockHours, star.name + " upgraded " + titleCase(field) + " to " + star[field] + "."));
  }

  function buildGate(starId) {
    var star = getStar(app.state, starId);
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    if (star.ownerId !== HUMAN_PLAYER_ID || star.gate) {
      return;
    }
    if (human.credits < gateCost(star)) {
      showToast("You need more credits for a warp gate.");
      return;
    }
    human.credits -= gateCost(star);
    star.gate = true;
    app.state.messages.unshift(makeMessage(app.state.clockHours, "Warp gate completed at " + star.name + "."));
  }

  function buildCarrier(starId) {
    var star = getStar(app.state, starId);
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    if (star.ownerId !== HUMAN_PLAYER_ID) {
      return;
    }
    if (human.credits < carrierCost(app.state, star)) {
      showToast("You need more credits to commission a carrier.");
      return;
    }
    human.credits -= carrierCost(app.state, star);
    var carrier = createCarrierAtStar(app.state, HUMAN_PLAYER_ID, starId);
    getRouteOrderDraft(carrier.id);
    app.state.selection = { type: "carrier", id: carrier.id };
    app.ui.routeModeCarrierId = carrier.id;
    showToast(carrier.name + " is ready for orders.");
  }

  function createCarrierAtStar(state, ownerId, starId) {
    var carrier = {
      id: state.nextCarrierId++,
      name: state.players[ownerId].name.split(" ")[0] + " " + carrierRomanSuffix(state, ownerId),
      ownerId: ownerId,
      ships: 0,
      dockedStarId: starId,
      transit: null,
      route: []
    };
    state.carriers.push(carrier);
    return carrier;
  }

  function carrierRomanSuffix(state, ownerId) {
    var count = carriersForOwner(state, ownerId).length + 1;
    var romans = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
    return romans[Math.min(romans.length - 1, count - 1)];
  }

  function transferShips(carrierId, amount) {
    var carrier = getCarrier(app.state, carrierId);
    if (!carrier || carrier.dockedStarId === null) {
      return;
    }
    var star = getStar(app.state, carrier.dockedStarId);
    if (star.ownerId !== HUMAN_PLAYER_ID) {
      return;
    }
    if (amount > 0) {
      var moved = Math.min(amount, Math.max(0, star.ships));
      star.ships -= moved;
      carrier.ships += moved;
    } else {
      var returned = Math.min(-amount, carrier.ships);
      carrier.ships -= returned;
      star.ships += returned;
    }
  }

  function setTransferTarget(carrierId, target) {
    var carrier = getCarrier(app.state, carrierId);
    if (!carrier || carrier.dockedStarId === null) {
      return;
    }

    var star = getStar(app.state, carrier.dockedStarId);
    if (!star || star.ownerId !== HUMAN_PLAYER_ID) {
      return;
    }

    var totalShips = carrier.ships + star.ships;
    var input = document.getElementById(target === "carrier" ? "carrierTarget-" + carrierId : "starTarget-" + carrierId);
    if (!input) {
      return;
    }

    var desired = clamp(sanitizeWholeNumber(input.value), 0, totalShips);
    if (target === "carrier") {
      carrier.ships = desired;
      star.ships = totalShips - desired;
    } else {
      star.ships = desired;
      carrier.ships = totalShips - desired;
    }
  }

  function transferAllShips(carrierId, target) {
    var carrier = getCarrier(app.state, carrierId);
    if (!carrier || carrier.dockedStarId === null) {
      return;
    }

    var star = getStar(app.state, carrier.dockedStarId);
    if (!star || star.ownerId !== HUMAN_PLAYER_ID) {
      return;
    }

    var totalShips = carrier.ships + star.ships;
    if (target === "carrier") {
      carrier.ships = totalShips;
      star.ships = 0;
    } else {
      star.ships = totalShips;
      carrier.ships = 0;
    }
  }

  function clearCarrierRoute(carrierId) {
    var carrier = getCarrier(app.state, carrierId);
    if (!carrier) {
      return;
    }
    carrier.route = [];
    app.ui.routeModeCarrierId = null;
  }

  function removeWaypoint(carrierId, index) {
    var carrier = getCarrier(app.state, carrierId);
    if (!carrier || index < 0 || index >= carrier.route.length) {
      return;
    }
    carrier.route.splice(index, 1);
  }

  function launchCarrierIfPossible(state, carrier) {
    if (!carrier || carrier.dockedStarId === null || !carrier.route.length) {
      return;
    }
    var originId = carrier.dockedStarId;
    var waypoint = carrier.route[0];
    var destinationId = getWaypointStarId(waypoint);
    if (!canTravelDirect(state, carrier.ownerId, originId, destinationId)) {
      if (carrier.ownerId === HUMAN_PLAYER_ID) {
        showToast("Destination is outside propulsion range.");
      }
      return;
    }
    carrier.route.shift();
    var eta = travelHours(state, carrier.ownerId, originId, destinationId);
    carrier.transit = {
      fromStarId: originId,
      toStarId: destinationId,
      totalHours: eta,
      hoursRemaining: eta,
      order: normalizeWaypointOrder(getWaypointOrder(waypoint)),
      finalTickDistance: distanceBetweenStars(getStar(state, originId), getStar(state, destinationId)) / eta
    };
    carrier.dockedStarId = null;
    state.messages.unshift(makeMessage(state.clockHours, carrier.name + " launched for " + getStar(state, destinationId).name + "."));
  }

  function humanSetRelation(targetId, relation) {
    var accepted = relation === "war" || relation === "truce" || relation === "neutral" || aiAcceptsRelation(app.state, targetId, relation);
    if (!accepted) {
      showToast(getPlayer(app.state, targetId).name + " refused the proposal.");
      adjustTrust(app.state, HUMAN_PLAYER_ID, targetId, -0.05);
      return;
    }
    setSymmetricRelation(app.state, HUMAN_PLAYER_ID, targetId, relation);
  }

  function aiAcceptsRelation(state, aiId, relation) {
    var humanPower = computePower(state, HUMAN_PLAYER_ID);
    var aiPower = computePower(state, aiId);
    var trust = getPlayer(state, HUMAN_PLAYER_ID).trust[aiId];
    if (relation === "alliance") {
      return trust > 0.45 || humanPower > aiPower * 1.08;
    }
    if (relation === "truce") {
      return trust > 0.3 || aiPower < humanPower * 0.95;
    }
    return true;
  }

  function giftCredits(targetId) {
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    if (human.credits < 25) {
      showToast("Not enough credits to send a gift.");
      return;
    }
    human.credits -= 25;
    getPlayer(app.state, targetId).credits += 25;
    adjustTrust(app.state, HUMAN_PLAYER_ID, targetId, 0.12);
    app.state.messages.unshift(makeMessage(app.state.clockHours, "You transferred 25 credits to " + getPlayer(app.state, targetId).name + "."));
  }

  function shareTech(targetId) {
    var human = getPlayer(app.state, HUMAN_PLAYER_ID);
    var other = getPlayer(app.state, targetId);
    if (human.relations[targetId] !== "alliance") {
      showToast("Only allies will accept direct tech sharing.");
      return;
    }
    var focus = human.researchFocus;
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
    adjustTrust(app.state, HUMAN_PLAYER_ID, targetId, 0.18);
    app.state.messages.unshift(makeMessage(app.state.clockHours, "You shared " + titleCase(focus) + " research with " + other.name + "."));
  }

  function setSymmetricRelation(state, firstId, secondId, relation) {
    state.players[firstId].relations[secondId] = relation;
    state.players[secondId].relations[firstId] = relation;
    adjustTrust(state, firstId, secondId, relation === "alliance" ? 0.1 : relation === "war" ? -0.1 : 0.04);
    state.messages.unshift(makeMessage(state.clockHours, state.players[firstId].name + " and " + state.players[secondId].name + " are now in " + RELATIONS[relation].name.toLowerCase() + "."));
  }

  function adjustTrust(state, firstId, secondId, delta) {
    state.players[firstId].trust[secondId] = clamp(state.players[firstId].trust[secondId] + delta, 0, 1);
    state.players[secondId].trust[firstId] = clamp(state.players[secondId].trust[firstId] + delta * 0.72, 0, 1);
  }

  function onPointerDown(event) {
    app.dom.canvas.setPointerCapture(event.pointerId);
    app.ui.pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
    app.ui.pendingTap = { x: event.clientX, y: event.clientY, time: performance.now() };
    app.ui.gesture = snapshotGesture();
  }

  function onPointerMove(event) {
    if (!app.ui.pointers[event.pointerId]) {
      return;
    }
    var previous = app.ui.pointers[event.pointerId];
    app.ui.pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
    var pointers = pointerArray();

    if (pointers.length === 1) {
      var dx = event.clientX - previous.x;
      var dy = event.clientY - previous.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        app.ui.pendingTap = null;
      }
      if (event.shiftKey) {
        panCamera(dx, dy);
      } else {
        app.ui.camera.yaw += dx * 0.0052;
        app.ui.camera.pitch = clamp(app.ui.camera.pitch + dy * 0.0042, -1.15, 1.2);
      }
    } else if (pointers.length >= 2) {
      app.ui.pendingTap = null;
      var first = pointers[0];
      var second = pointers[1];
      var currentDistance = distance2d(first.x, first.y, second.x, second.y);
      var currentCenter = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      if (app.ui.gesture) {
        app.ui.camera.distance = clamp(app.ui.gesture.cameraDistance - (currentDistance - app.ui.gesture.distance) * 0.9, 280, 1800);
        panCamera(currentCenter.x - app.ui.gesture.center.x, currentCenter.y - app.ui.gesture.center.y);
      }
    }
  }

  function onPointerUp(event) {
    delete app.ui.pointers[event.pointerId];
    if (app.ui.pendingTap && performance.now() - app.ui.pendingTap.time < 260) {
      handleMapTap(app.ui.pendingTap.x, app.ui.pendingTap.y);
    }
    app.ui.pendingTap = null;
    app.ui.gesture = snapshotGesture();
  }

  function snapshotGesture() {
    var pointers = pointerArray();
    if (pointers.length >= 2) {
      return {
        distance: distance2d(pointers[0].x, pointers[0].y, pointers[1].x, pointers[1].y),
        center: {
          x: (pointers[0].x + pointers[1].x) / 2,
          y: (pointers[0].y + pointers[1].y) / 2
        },
        cameraDistance: app.ui.camera.distance
      };
    }
    return null;
  }

  function pointerArray() {
    return Object.keys(app.ui.pointers).map(function (id) {
      return app.ui.pointers[id];
    });
  }

  function onWheel(event) {
    event.preventDefault();
    app.ui.camera.distance = clamp(app.ui.camera.distance + event.deltaY * 0.75, 280, 1800);
  }

  function panCamera(dx, dy) {
    var camera = cameraState();
    var worldPerPixel = app.ui.camera.distance / camera.focal;
    app.ui.camera.target.x += (-camera.right.x * dx + camera.up.x * dy) * worldPerPixel;
    app.ui.camera.target.y += (-camera.right.y * dx + camera.up.y * dy) * worldPerPixel;
    app.ui.camera.target.z += (-camera.right.z * dx + camera.up.z * dy) * worldPerPixel;
  }

  function handleMapTap(x, y) {
    var target = hitTest(x, y);
    if (!target) {
      return;
    }
    if (app.ui.routeModeCarrierId !== null && target.type === "star") {
      queueWaypoint(app.ui.routeModeCarrierId, target.id);
      return;
    }
    app.state.selection = { type: target.type, id: target.id };
    if (target.type === "star") {
      centerOnWorld(getStar(app.state, target.id));
    } else {
      centerOnWorld(carrierWorldPosition(app.state, getCarrier(app.state, target.id)));
    }
    app.ui.dirty = true;
  }

  function queueWaypoint(carrierId, starId) {
    var carrier = getCarrier(app.state, carrierId);
    if (!carrier) {
      return;
    }
    var anchorWaypoint = carrier.route.length ? carrier.route[carrier.route.length - 1] : null;
    var anchorId = anchorWaypoint ? getWaypointStarId(anchorWaypoint) : (carrier.transit ? carrier.transit.toStarId : carrier.dockedStarId);
    if (anchorId === null || !canTravelDirect(app.state, carrier.ownerId, anchorId, starId)) {
      showToast("That leg is beyond propulsion range.");
      return;
    }
    carrier.route.push(createWaypoint(starId, getRouteOrderDraft(carrier.id)));
    app.state.selection = { type: "carrier", id: carrier.id };
    app.ui.dirty = true;
  }

  function hitTest(x, y) {
    var best = null;
    var bestScore = Infinity;
    app.ui.hitTargets.forEach(function (target) {
      var dx = target.x - x;
      var dy = target.y - y;
      var distance = Math.sqrt(dx * dx + dy * dy);
      if (distance <= target.radius) {
        var score = distance + target.depth * 0.001;
        if (score < bestScore) {
          bestScore = score;
          best = target;
        }
      }
    });
    return best;
  }

  function centerCurrentSelection() {
    if (!app.state.selection) {
      return;
    }
    if (app.state.selection.type === "star") {
      centerOnWorld(getStar(app.state, app.state.selection.id));
    } else {
      centerOnWorld(carrierWorldPosition(app.state, getCarrier(app.state, app.state.selection.id)));
    }
  }

  function centerOnWorld(point) {
    app.ui.camera.target.x = point.x;
    app.ui.camera.target.y = point.y;
    app.ui.camera.target.z = point.z;
  }

  function ensureSelectionIsValid() {
    if (!app.state.selection) {
      return;
    }
    if (app.state.selection.type === "star" && !getStar(app.state, app.state.selection.id)) {
      app.state.selection = null;
    }
    if (app.state.selection.type === "carrier" && !getCarrier(app.state, app.state.selection.id)) {
      app.state.selection = null;
    }
  }

  function buildBackgroundStars() {
    var colors = ["rgba(255,255,255,0.95)", "rgba(154,214,255,0.7)", "rgba(255,238,206,0.6)"];
    var i;
    for (i = 0; i < 240; i += 1) {
      app.ui.backgroundStars.push({
        x: Math.random(),
        y: Math.random(),
        radius: Math.random() * 1.8 + 0.4,
        alpha: Math.random() * 0.65 + 0.14,
        color: colors[Math.floor(Math.random() * colors.length)]
      });
    }
  }

  function saveGame(manual) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(app.state));
      if (manual) {
        showToast("Campaign saved to local storage.");
      }
    } catch (error) {
      if (manual) {
        showToast("Save failed.");
      }
    }
  }

  function loadGame() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.players || !parsed.stars || !parsed.carriers) {
        return null;
      }
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function normalizeGameState(state) {
    if (!state) {
      return createNewGame(Date.now());
    }

    state.messages = state.messages || [];
    state.visibility = state.visibility || {};
    state.players = state.players || [];
    state.carriers = state.carriers || [];
    state.nextCarrierId = state.nextCarrierId || 1;

    state.players.forEach(function (player) {
      player.researchFocus = isValidTechId(player.researchFocus) ? player.researchFocus : TECHS[0].id;
      player.queuedResearchFocus = isValidTechId(player.queuedResearchFocus) && player.queuedResearchFocus !== player.researchFocus ? player.queuedResearchFocus : null;
      player.researchProgress = sanitizeResearchProgress(player.researchProgress);
    });

    state.carriers.forEach(function (carrier) {
      carrier.route = normalizeRoute(carrier.route);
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

  function normalizeRoute(route) {
    return (route || []).map(function (waypoint) {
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

  function defaultWaypointOrder() {
    return { type: "none", amount: 0 };
  }

  function normalizeWaypointOrder(order) {
    var normalized = order || defaultWaypointOrder();
    var type = normalized.type || "none";
    if (!isValidWaypointOrderType(type)) {
      type = "none";
    }
    return {
      type: type,
      amount: sanitizeWholeNumber(normalized.amount)
    };
  }

  function createWaypoint(starId, order) {
    return {
      starId: Number(starId),
      order: normalizeWaypointOrder(order)
    };
  }

  function getWaypointStarId(waypoint) {
    return typeof waypoint === "number" ? waypoint : waypoint.starId;
  }

  function getWaypointOrder(waypoint) {
    return normalizeWaypointOrder(waypoint && waypoint.order);
  }

  function getRouteOrderDraft(carrierId) {
    if (!app.ui.routeOrderDrafts[carrierId]) {
      app.ui.routeOrderDrafts[carrierId] = defaultWaypointOrder();
    }
    return app.ui.routeOrderDrafts[carrierId];
  }

  function renderWaypointOrderOptions(selectedType) {
    var options = [
      { value: "none", label: "Do nothing" },
      { value: "drop_all", label: "Drop all ships" },
      { value: "collect_all", label: "Collect all ships" },
      { value: "drop_amount", label: "Drop specific amount" },
      { value: "collect_amount", label: "Collect specific amount" },
      { value: "garrison", label: "Garrison planet" }
    ];

    return options.map(function (option) {
      return '<option value="' + option.value + '"' + (selectedType === option.value ? " selected" : "") + ">" + option.label + "</option>";
    }).join("");
  }

  function waypointOrderUsesAmount(type) {
    return type === "drop_amount" || type === "collect_amount" || type === "garrison";
  }

  function describeWaypointOrder(order) {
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

  function isValidWaypointOrderType(type) {
    return type === "none" || type === "drop_all" || type === "collect_all" || type === "drop_amount" || type === "collect_amount" || type === "garrison";
  }

  function syncWaypointAmountFieldDisabled(scope, carrierId, index, orderType) {
    var suffix = scope === "route" ? carrierId + "-" + index : String(carrierId);
    var fieldId = scope === "route" ? "routeWaypointAmount-" + suffix : "waypointOrderAmount-" + suffix;
    var amountField = document.getElementById(fieldId);
    if (!amountField) {
      return;
    }
    amountField.disabled = !waypointOrderUsesAmount(orderType);
  }

  function describeStarConflict(state, star) {
    if (!starHasCombat(state, star)) {
      return "None";
    }

    var defenders = defenderTeamOwners(state, star);
    var attackers = attackerTeamOwners(state, star, defenders);
    return defenders.length + " vs " + attackers.length;
  }

  function getStar(state, id) {
    var i;
    for (i = 0; i < state.stars.length; i += 1) {
      if (state.stars[i].id === id) {
        return state.stars[i];
      }
    }
    return null;
  }

  function getCarrier(state, id) {
    var i;
    for (i = 0; i < state.carriers.length; i += 1) {
      if (state.carriers[i].id === id) {
        return state.carriers[i];
      }
    }
    return null;
  }

  function destroyCarrier(state, carrierId, message) {
    var i;
    for (i = 0; i < state.carriers.length; i += 1) {
      if (state.carriers[i].id === carrierId) {
        state.carriers.splice(i, 1);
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
  }

  function getPlayer(state, id) {
    return state.players[id];
  }

  function ownedStarsFor(state, ownerId) {
    return state.stars.filter(function (star) {
      return star.ownerId === ownerId;
    });
  }

  function carriersForOwner(state, ownerId) {
    return state.carriers.filter(function (carrier) {
      return carrier.ownerId === ownerId;
    });
  }

  function countCarriersDockedAt(state, starId, ownerId) {
    return state.carriers.filter(function (carrier) {
      return carrier.ownerId === ownerId && carrier.dockedStarId === starId;
    }).length;
  }

  function dockedCarriersAtStar(state, starId, ownerId) {
    return state.carriers.filter(function (carrier) {
      return carrier.dockedStarId === starId && (ownerId === undefined || carrier.ownerId === ownerId);
    });
  }

  function dockedCarrierShipsAtStar(state, starId, ownerId) {
    return dockedCarriersAtStar(state, starId, ownerId).reduce(function (sum, carrier) {
      return sum + carrier.ships;
    }, 0);
  }

  function totalDefendingShipsAtStar(state, star) {
    if (star.ownerId === null) {
      return star.ships;
    }
    return star.ships + dockedCarrierShipsAtStar(state, star.id, star.ownerId);
  }

  function clearDockedCarriersForOwner(state, starId, ownerId) {
    if (ownerId === null || ownerId === undefined) {
      return;
    }
    var carriers = dockedCarriersAtStar(state, starId, ownerId).slice();
    var i;
    for (i = 0; i < carriers.length; i += 1) {
      destroyCarrier(state, carriers[i].id, carriers[i].name + " was lost when " + getStar(state, starId).name + " fell.");
    }
  }

  function computePlayerStats(state, playerId) {
    var stars = ownedStarsFor(state, playerId);
    var carriers = carriersForOwner(state, playerId);
    var ships = 0;
    var economy = 0;
    var industry = 0;
    var science = 0;
    var i;
    for (i = 0; i < stars.length; i += 1) {
      ships += stars[i].ships;
      economy += stars[i].economy;
      industry += stars[i].industry;
      science += stars[i].science;
    }
    for (i = 0; i < carriers.length; i += 1) {
      ships += carriers[i].ships;
    }
    return {
      stars: stars.length,
      carriers: carriers.length,
      ships: ships,
      economy: economy,
      industry: industry,
      science: science
    };
  }

  function computePower(state, playerId) {
    var player = getPlayer(state, playerId);
    var stats = player.stats || computePlayerStats(state, playerId);
    var techPower = 0;
    TECHS.forEach(function (tech) {
      techPower += player.tech[tech.id];
    });
    return Math.round(stats.ships + stats.industry * 4 + stats.economy * 2 + techPower * 8);
  }

  function economyIncomePerCycle(player, stats) {
    return stats.economy * (6 + player.tech.banking * 2);
  }

  function shipsProducedPerCycle(player, stats) {
    return stats.industry * (2 + player.tech.manufacturing);
  }

  function researchProducedPerCycle(player, stats) {
    return stats.science * (2 + player.tech.experimentation);
  }

  function researchProducedPerTick(player, stats) {
    return researchProducedPerCycle(player, stats) / PRODUCTION_CYCLE_HOURS;
  }

  function travelHours(state, ownerId, fromId, toId) {
    var from = getStar(state, fromId);
    var to = getStar(state, toId);
    if (isWormholeLink(state, fromId, toId)) {
      return 1;
    }
    var speed = 26 + getPlayer(state, ownerId).tech.propulsion * 8;
    if (from.gate && to.gate) {
      speed *= 2.6;
    }
    return Math.max(1, Math.ceil(distanceBetweenStars(from, to) / speed));
  }

  function canTravelDirect(state, ownerId, fromId, toId) {
    if (fromId === toId) {
      return false;
    }
    if (isWormholeLink(state, fromId, toId)) {
      return true;
    }
    return distanceBetweenStars(getStar(state, fromId), getStar(state, toId)) <= hyperspaceRange(getPlayer(state, ownerId));
  }

  function isWormholeLink(state, fromId, toId) {
    var i;
    for (i = 0; i < state.wormholes.length; i += 1) {
      var link = state.wormholes[i];
      if ((link.a === fromId && link.b === toId) || (link.b === fromId && link.a === toId)) {
        return true;
      }
    }
    return false;
  }

  function carrierWorldPosition(state, carrier) {
    if (carrier.transit) {
      var from = getStar(state, carrier.transit.fromStarId);
      var to = getStar(state, carrier.transit.toStarId);
      var ratio = 1 - carrier.transit.hoursRemaining / carrier.transit.totalHours;
      return {
        x: lerp(from.x, to.x, ratio),
        y: lerp(from.y, to.y, ratio) + 12,
        z: lerp(from.z, to.z, ratio)
      };
    }
    var star = getStar(state, carrier.dockedStarId);
    var offset = carrier.id % 5 * 7;
    return {
      x: star.x + offset,
      y: star.y + 16 + carrier.id % 3 * 4,
      z: star.z - offset
    };
  }

  function carrierRouteWorldPoints(state, carrier) {
    var points = [carrierWorldPosition(state, carrier)];
    if (carrier.transit) {
      points.push(starToPoint(getStar(state, carrier.transit.toStarId)));
    }
    carrier.route.forEach(function (waypoint) {
      points.push(starToPoint(getStar(state, getWaypointStarId(waypoint))));
    });
    return points;
  }

  function starToPoint(star) {
    return { x: star.x, y: star.y, z: star.z };
  }

  function scanningRange(player) {
    return 170 + player.tech.scanning * 55;
  }

  function hyperspaceRange(player) {
    return 170 + player.tech.propulsion * 70;
  }

  function researchCost(level) {
    return 24 + level * 18;
  }

  function upgradeCost(star, field, player) {
    var baseCost = (field === "industry" ? 22 : field === "science" ? 18 : 16) + star[field] * 10;
    if (!player || !player.tech) {
      return baseCost;
    }
    return Math.max(5, Math.ceil(baseCost * Math.max(0.55, 1 - Math.max(0, player.tech.terraforming - 1) * 0.06)));
  }

  function gateCost(star) {
    return 75 + star.industry * 8;
  }

  function carrierCost(state, star) {
    return 25;
  }

  function canUpgradeStar(player, star, field) {
    if (star.ownerId !== player.id) {
      return false;
    }
    return true;
  }

  function areAllied(state, firstId, secondId) {
    return firstId !== null && secondId !== null && getPlayer(state, firstId).relations[secondId] === "alliance";
  }

  function isHostile(state, firstId, secondId) {
    if (secondId === null) {
      return true;
    }
    return getPlayer(state, firstId).relations[secondId] === "war";
  }

  function describeCarrierLocation(state, carrier) {
    if (carrier.transit) {
      return getStar(state, carrier.transit.fromStarId).name + " -> " + getStar(state, carrier.transit.toStarId).name + " (" + carrier.transit.hoursRemaining + "h)";
    }
    return "Docked at " + getStar(state, carrier.dockedStarId).name;
  }

  function isCarrierVisible(carrier) {
    if (carrier.transit) {
      var point = carrierWorldPosition(app.state, carrier);
      return app.state.stars.some(function (star) {
        return app.state.visibility[star.id] && distanceToPoint(star, point) < 72;
      });
    }
    return !!app.state.visibility[carrier.dockedStarId];
  }

  function makeMessage(hour, text) {
    return { hour: hour, text: text };
  }

  function showToast(text) {
    app.dom.toast.textContent = text;
    app.dom.toast.classList.remove("hidden");
    app.ui.toastTimer = 2600;
  }

  function randomFromState(state) {
    var x = Math.sin(state.clockHours * 12.9898 + state.seed * 0.0001) * 43758.5453;
    return x - Math.floor(x);
  }

  function seededRandom(seed) {
    var value = seed % 2147483647;
    if (value <= 0) {
      value += 2147483646;
    }
    return function () {
      value = value * 16807 % 2147483647;
      return (value - 1) / 2147483646;
    };
  }

  function distanceBetweenStars(a, b) {
    return distanceToPoint(a, b);
  }

  function distanceToPoint(a, point) {
    var dx = a.x - point.x;
    var dy = a.y - point.y;
    var dz = a.z - point.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function distance2d(ax, ay, bx, by) {
    var dx = ax - bx;
    var dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function sanitizeWholeNumber(value) {
    var parsed = Number(value);
    if (!isFinite(parsed) || parsed < 0) {
      return 0;
    }
    return Math.floor(parsed);
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function cross(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x
    };
  }

  function normalize(vector) {
    var magnitude = Math.sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z) || 1;
    return {
      x: vector.x / magnitude,
      y: vector.y / magnitude,
      z: vector.z / magnitude
    };
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function hexToRgba(hex, alpha) {
    var cleaned = hex.replace("#", "");
    var bigint = parseInt(cleaned, 16);
    return "rgba(" + (bigint >> 16 & 255) + ", " + (bigint >> 8 & 255) + ", " + (bigint & 255) + ", " + alpha + ")";
  }

  function formatRate(value) {
    if (Math.abs(value - Math.round(value)) < 0.001) {
      return String(Math.round(value));
    }
    return value.toFixed(value >= 10 ? 1 : 2);
  }

  function formatResearchProgress(value) {
    return formatRate(sanitizeResearchProgress(value));
  }

  function sanitizeResearchProgress(value) {
    var parsed = Number(value);
    if (!isFinite(parsed) || parsed < 0) {
      return 0;
    }
    return parsed;
  }

  function isValidTechId(techId) {
    return TECHS.some(function (tech) {
      return tech.id === techId;
    });
  }

  function describeResearchPlan(player) {
    var description = titleCase(player.researchFocus) + " focus";
    if (player.queuedResearchFocus) {
      description += " -> " + titleCase(player.queuedResearchFocus) + " queued";
    }
    return description;
  }

  function describeResearchStatus(player) {
    return titleCase(player.researchFocus) + " " + formatResearchProgress(player.researchProgress) + " / " + researchCost(player.tech[player.researchFocus]) + (player.queuedResearchFocus ? " -> " + titleCase(player.queuedResearchFocus) : "");
  }

  function statsLine(label, tickValue, cycleValue) {
    return '<div class="stats-line"><span class="small-print">' + escapeHtml(label) + '</span><strong>' + escapeHtml(tickValue) + '</strong><span class="selection-meta">' + escapeHtml(cycleValue) + "</span></div>";
  }

  function metricBlock(label, value) {
    return '<div class="metric"><span class="metric-label">' + escapeHtml(label) + '</span><strong class="metric-value">' + escapeHtml(String(value)) + "</strong></div>";
  }

  function intelCard(label, value) {
    return '<div class="intel-card"><span class="mini-label">' + escapeHtml(label) + '</span><strong>' + escapeHtml(String(value)) + "</strong></div>";
  }

  function actionButton(action, label, data, enabled) {
    var attrs = Object.keys(data || {}).map(function (key) {
      return 'data-' + key + '="' + escapeHtml(String(data[key])) + '"';
    }).join(" ");
    return '<button class="action-btn' + (enabled ? " primary" : "") + '" data-action="' + action + '" ' + attrs + (enabled ? "" : " disabled") + ">" + escapeHtml(label) + "</button>";
  }

  function titleCase(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function formatClock(hours) {
    var cycle = Math.floor(hours / 24) + 1;
    var hour = hours % 24;
    return "Cycle " + cycle + " - " + String(hour).padStart(2, "0") + ":00";
  }

  function isSelected(type, id) {
    return !!app.state.selection && app.state.selection.type === type && app.state.selection.id === id;
  }
}());
