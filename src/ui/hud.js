import { app } from "../core/app-context.js";
import { TICKS_PER_HOUR_OPTIONS, formatTicksPerHour, getGalaxyProfilePreset } from "../core/game-settings.js";
import {
  HUMAN_PLAYER_ID,
  PRODUCTION_CYCLE_HOURS,
  RELATIONS,
  TECHS,
  WAYPOINT_ORDER_OPTIONS
} from "../core/config.js";
import {
  canTradeWithPlayer,
  canUpgradeStar,
  carriersForOwner,
  computePlayerStats,
  computePower,
  configuredCarrierCost,
  configuredGateCost,
  configuredUpgradeCost,
  carrierCurrentEtaHours,
  carrierFinalEtaHours,
  describeCarrierLocation,
  describeWaypointOrder,
  dockedCarriersAtStar,
  effectiveNaturalResources,
  getCarrier,
  getIncomingAllianceRequests,
  getMailThread,
  getMailThreadsForPlayer,
  getOutgoingAllianceRequests,
  getPlayer,
  getRouteOrderDraft,
  getScanSharingConfig,
  getStar,
  getWaypointOrder,
  getWaypointStarId,
  hostilityNoticeRemaining,
  hyperspaceRange,
  isTechEnabled,
  naturalResourcesValue,
  ownedStarsFor,
  researchCostForTech,
  scanningRange,
  techShareCost,
  totalDefendingShipsAtStar,
  waypointOrderUsesAmount
} from "../game/model.js";
import {
  describeStarConflict,
  researchProducedPerCycle,
  researchProducedPerTick,
  shipsProducedPerCycle,
  shipsProducedPerTick
} from "../game/systems.js";
import {
  escapeHtml,
  formatClock,
  formatRate,
  formatResearchProgress,
  hexToRgba,
  sanitizeWholeNumber,
  titleCase
} from "../core/utils.js";

export function renderHud() {
  const focusSnapshot = captureFocusedField();
  const state = app.state;
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const freezePanels = !app.ui.forceSelectionRender && shouldFreezePanelRenders(focusSnapshot);
  const freezeInfra = !app.ui.forceSelectionRender && shouldFreezeInfraRender(focusSnapshot);

  app.dom.clockLabel.textContent = formatClock(state.clockHours);
  app.dom.creditsLabel.textContent = String(human.credits);
  app.dom.researchLabel.textContent = describeResearchStatus(human);
  app.dom.networkLabel.textContent = describeNetworkStatus();
  app.dom.pauseBtn.textContent = state.paused ? "Resume" : "Pause";

  renderChromeLayout();
  updateSpeedButtons();
  updateMultiplayerControls();
  if (!freezePanels) {
    renderSelection();
    renderTabs();
  }

  app.dom.waypointBanner.classList.toggle("hidden", app.ui.routeModeCarrierId === null);
  app.dom.helpOverlay.classList.toggle("hidden", !app.ui.overlayHelpOpen);
  app.dom.helpOverlay.setAttribute("aria-hidden", app.ui.overlayHelpOpen ? "false" : "true");
  renderInfraOverlay(freezeInfra);
  renderStatsOverlay();
  app.ui.forceSelectionRender = false;
  restoreFocusedField(focusSnapshot);
}

function renderChromeLayout() {
  const layout = app.ui.layout;

  app.dom.appShell.dataset.leftPanel = layout.leftCollapsed ? "collapsed" : "open";
  app.dom.appShell.dataset.rightPanel = layout.rightCollapsed ? "collapsed" : "open";

  app.dom.leftPanel.setAttribute("aria-expanded", layout.leftCollapsed ? "false" : "true");
  app.dom.rightPanel.setAttribute("aria-expanded", layout.rightCollapsed ? "false" : "true");

  app.dom.leftPanelToggleBtn.textContent = layout.leftCollapsed ? "Open" : "Collapse";
  app.dom.rightPanelToggleBtn.textContent = layout.rightCollapsed ? "Open" : "Collapse";
}

function updateSpeedButtons() {
  if (!app.dom.speedSelect) {
    return;
  }
  ensureSpeedOptions();
  const currentSpeed = String(Math.max(1, Number(app.state.speed) || 1));
  if (!Array.from(app.dom.speedSelect.options).some((option) => option.value === currentSpeed)) {
    const dynamicOption = document.createElement("option");
    dynamicOption.value = currentSpeed;
    dynamicOption.textContent = formatTicksPerHour(currentSpeed);
    app.dom.speedSelect.appendChild(dynamicOption);
  }
  app.dom.speedSelect.value = currentSpeed;
}

function ensureSpeedOptions() {
  if (!app.dom.speedSelect || app.dom.speedSelect.options.length) {
    return;
  }
  TICKS_PER_HOUR_OPTIONS.forEach((optionData) => {
    const option = document.createElement("option");
    option.value = String(optionData.value);
    option.textContent = optionData.label;
    app.dom.speedSelect.appendChild(option);
  });
}

function describeNetworkStatus() {
  if (!app.net.enabled) {
    return "Lobby Preview";
  }
  const role = app.net.host ? "Host" : "Client";
  const status = app.net.connected ? role : "Reconnecting";
  const name = app.net.gameName ? app.net.gameName : "Room " + app.net.roomId;
  const scale = app.net.playerCount ? ' - ' + app.net.playerCount + 'p' : '';
  const resolvedProfileId = app.state && app.state.config && app.state.config.galaxyProfileResolved ? app.state.config.galaxyProfileResolved : (app.net.settings && app.net.settings.galaxyProfile ? app.net.settings.galaxyProfile : 'custom');
  const profile = getGalaxyProfilePreset(resolvedProfileId);
  return name + scale + ' - ' + profile.label + " - " + status;
}

function updateMultiplayerControls() {
  const preRoomLocked = !app.net.enabled;
  const hostLocked = app.net.enabled && !app.net.host;
  const disableRoomControls = preRoomLocked || hostLocked;
  const controlTitle = preRoomLocked
    ? "Join or host a room first."
    : hostLocked
      ? "Host only in multiplayer."
      : "";

  setControlDisabled(app.dom.pauseBtn, disableRoomControls, controlTitle);
  setControlDisabled(app.dom.speedSelect, disableRoomControls, controlTitle);
  document.querySelectorAll('[data-action="advance-24"], [data-action="new-game"]').forEach((button) => setControlDisabled(button, disableRoomControls, controlTitle));
}

function setControlDisabled(button, disabled, title) {
  if (!button) {
    return;
  }
  button.disabled = !!disabled;
  if (title) {
    button.title = title;
  } else {
    button.removeAttribute("title");
  }
}

function captureFocusedField() {
  const active = document.activeElement;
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
    liveRender: active.dataset.liveRender === "true",
    withinSelection: app.dom.selectionContent.contains(active),
    selectionKey: selectionStateKey(app.state.selection),
    withinTab: app.dom.tabContent.contains(active),
    activeTab: app.ui.activeTab,
    withinInfra: app.dom.infraContent.contains(active),
    overlayInfraOpen: app.ui.overlayInfraOpen
  };
}

function restoreFocusedField(snapshot) {
  if (!snapshot) {
    return;
  }
  const field = document.getElementById(snapshot.id);
  if (!field) {
    return;
  }
  if (document.activeElement === field) {
    return;
  }
  if (snapshot.value !== undefined) {
    field.value = snapshot.value;
  }
  if (typeof field.focus === "function") {
    field.focus({ preventScroll: true });
  }
  if (document.activeElement !== field) {
    return;
  }
  if (typeof field.setSelectionRange === "function" && snapshot.start !== null && snapshot.end !== null) {
    try {
      field.setSelectionRange(snapshot.start, snapshot.end);
    } catch (error) {
      // Some field types reject selection ranges.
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

function shouldFreezePanelRenders(snapshot) {
  return shouldFreezeSelectionRender(snapshot) || shouldFreezeTabRender(snapshot);
}

function shouldFreezeInfraRender(snapshot) {
  if (!snapshot || !snapshot.withinInfra) {
    return false;
  }
  if (!snapshot.overlayInfraOpen || !app.ui.overlayInfraOpen) {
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

function shouldFreezeTabRender(snapshot) {
  if (!snapshot || !snapshot.withinTab) {
    return false;
  }
  if (snapshot.liveRender) {
    return false;
  }
  if (snapshot.activeTab !== app.ui.activeTab) {
    return false;
  }
  return !!document.getElementById(snapshot.id);
}

function renderSelection() {
  if (!app.state.selection) {
    app.dom.selectionContent.innerHTML = '<div class="selection-card compact-card"><strong class="selection-title">No selection</strong><div class="selection-meta">Tap a star or carrier on the map to inspect it.</div></div>';
    return;
  }
  if (app.state.selection.type === "star") {
    app.dom.selectionContent.innerHTML = renderStarSelection(getStar(app.state, app.state.selection.id));
  } else {
    app.dom.selectionContent.innerHTML = renderCarrierSelection(getCarrier(app.state, app.state.selection.id));
  }
}

function renderStarSelection(star) {
  const owner = star.ownerId !== null ? getPlayer(app.state, star.ownerId) : null;
  const canManage = star.ownerId === HUMAN_PLAYER_ID;
  const dockedCarriers = dockedCarriersAtStar(app.state, star.id);
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const resourcePlayer = owner || human;
  const terrainSummary = describeStarTerrain(star);
  const gateConstructionEnabled = !app.state.config || !app.state.config.settings || app.state.config.settings.gateBuild !== "disabled";
  const actions = canManage
    ? [
      actionButton("upgrade-star", "Eco +" + configuredUpgradeCost(app.state, star, "economy", human), { id: star.id, field: "economy" }, canUpgradeStar(human, star, "economy")),
      actionButton("upgrade-star", "Ind +" + configuredUpgradeCost(app.state, star, "industry", human), { id: star.id, field: "industry" }, canUpgradeStar(human, star, "industry")),
      actionButton("upgrade-star", "Sci +" + configuredUpgradeCost(app.state, star, "science", human), { id: star.id, field: "science" }, canUpgradeStar(human, star, "science")),
      actionButton("build-gate", star.gate ? "Gate On" : "Gate " + configuredGateCost(app.state, human), { id: star.id }, !star.gate && gateConstructionEnabled),
      actionButton("build-carrier", "Carrier " + configuredCarrierCost(app.state), { id: star.id }, true)
    ].join("")
    : "";

  return [
    '<div class="selection-card compact-card">',
    '<div class="selection-title">' + escapeHtml(star.name) + '</div>',
    '<div class="selection-meta">' + (owner ? escapeHtml(owner.name) : "Unclaimed") + (star.gate ? " - Warp gate" : " - No gate") + '</div>',
    terrainSummary ? '<div class="selection-meta">Terrain: ' + escapeHtml(terrainSummary) + '</div>' : '',
    '<div class="metrics-grid compact-metrics-grid">',
    metricBlock("Ships", totalDefendingShipsAtStar(app.state, star)),
    metricBlock("Owner", owner ? owner.name.split(" ")[0] : "Neutral"),
    metricBlock("Natural", naturalResourcesValue(star)),
    metricBlock("Eff. Res", effectiveNaturalResources(star, resourcePlayer, app.state)),
    metricBlock("Economy", star.economy),
    metricBlock("Industry", star.industry),
    metricBlock("Science", star.science),
    metricBlock("Conflict", describeStarConflict(app.state, star)),
    '</div>',
    canManage ? '<div class="action-grid compact-action-grid">' + actions + '</div>' : '',
    dockedCarriers.length ? renderMiniList("Docked carriers", dockedCarriers.map((carrier) => {
      return '<button class="list-btn compact-list-btn" data-action="select-carrier" data-id="' + carrier.id + '"><strong>' + escapeHtml(carrier.name) + '</strong><span class="meta">' + carrier.ships + ' ships</span></button>';
    }).join("")) : '<div class="selection-meta">No carriers docked here.</div>',
    '</div>'
  ].join("");
}

function formatCarrierEta(hours) {
  return hours === null ? "Ready" : hours + "h";
}

function renderCarrierSelection(carrier) {
  if (!carrier) {
    return "";
  }

  const owner = getPlayer(app.state, carrier.ownerId);
  const currentEta = carrierCurrentEtaHours(app.state, carrier);
  const finalEta = carrierFinalEtaHours(app.state, carrier);
  const dockedStar = carrier.dockedStarId !== null ? getStar(app.state, carrier.dockedStarId) : null;
  const routeDraft = getRouteOrderDraft(carrier.id);
  const routeEntries = carrier.route.map((waypoint) => {
    const star = getStar(app.state, getWaypointStarId(waypoint));
    const order = getWaypointOrder(waypoint);
    return {
      name: star ? star.name : "Unknown Star",
      order
    };
  });

  return [
    '<div class="selection-card compact-card">',
    '<div class="selection-title">' + escapeHtml(carrier.name) + '</div>',
    '<div class="selection-meta">' + escapeHtml(owner.name) + ' - ' + escapeHtml(describeCarrierLocation(app.state, carrier)) + '</div>',
    '<div class="metrics-grid compact-metrics-grid">',
    metricBlock("Ships", carrier.ships),
    metricBlock("Status", carrier.transit ? "Transit" : carrier.launchQueued ? "Queued" : "Docked"),
    metricBlock("ETA Next", formatCarrierEta(currentEta)),
    metricBlock("ETA Final", formatCarrierEta(finalEta)),
    metricBlock("Route", routeEntries.length ? routeEntries.length + " hops" : "None"),
    '</div>',
    carrier.ownerId === HUMAN_PLAYER_ID ? '<div class="action-grid compact-action-grid">' +
      actionButton("transfer-ships", "+5", { id: carrier.id, amount: 5 }, !!dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID) +
      actionButton("transfer-ships", "-5", { id: carrier.id, amount: -5 }, !!dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID && carrier.ships > 0) +
      actionButton("toggle-route", app.ui.routeModeCarrierId === carrier.id ? "Stop Queue" : "Queue Route", { id: carrier.id }, !carrier.transit) +
      actionButton("launch-carrier", carrier.launchQueued ? "Queued" : "Launch", { id: carrier.id }, !carrier.transit && carrier.route.length > 0 && !carrier.launchQueued) +
      actionButton("clear-route", "Clear Route", { id: carrier.id }, carrier.route.length > 0 || carrier.transit) +
      '</div>' : '',
    dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID ? [
      '<div class="selection-card nested-card">',
      '<strong class="selection-title">Transfer Control</strong>',
      '<div class="selection-meta">Set either side to an exact value and the ships will move automatically.</div>',
      '<div class="route-order-grid compact-form-grid">',
      '<label class="field-stack"><span class="small-print">Carrier ships</span><input class="field-input" data-field="carrier-target" data-id="' + carrier.id + '" id="carrierTarget-' + carrier.id + '" type="number" min="0" step="1" value="' + carrier.ships + '"></label>',
      '<button class="action-btn primary" data-action="set-transfer-target" data-id="' + carrier.id + '" data-target="carrier">Set Carrier</button>',
      '<label class="field-stack"><span class="small-print">Planet ships</span><input class="field-input" data-field="star-target" data-id="' + carrier.id + '" id="starTarget-' + carrier.id + '" type="number" min="0" step="1" value="' + dockedStar.ships + '"></label>',
      '<button class="action-btn primary" data-action="set-transfer-target" data-id="' + carrier.id + '" data-target="star">Set Planet</button>',
      '<button class="action-btn" data-action="transfer-all" data-id="' + carrier.id + '" data-target="carrier">All to Carrier</button>',
      '<button class="action-btn" data-action="transfer-all" data-id="' + carrier.id + '" data-target="star">All to Planet</button>',
      '</div>',
      '</div>'
    ].join("") : '',
    carrier.ownerId === HUMAN_PLAYER_ID ? [
      '<div class="selection-card nested-card">',
      '<strong class="selection-title">New Waypoint Default</strong>',
      '<div class="selection-meta">Queue mode uses this order for each new star you tap.</div>',
      '<div class="route-order-grid compact-form-grid">',
      '<label class="field-stack"><span class="small-print">Action</span><select class="field-input" data-field="waypoint-order-type" data-id="' + carrier.id + '" id="waypointOrderType-' + carrier.id + '">' + renderWaypointOrderOptions(routeDraft.type) + '</select></label>',
      '<label class="field-stack"><span class="small-print">Amount</span><input class="field-input" data-field="waypoint-order-amount" data-id="' + carrier.id + '" id="waypointOrderAmount-' + carrier.id + '" type="number" min="0" step="1" value="' + routeDraft.amount + '"' + (waypointOrderUsesAmount(routeDraft.type) ? '' : ' disabled') + '></label>',
      '<div class="selection-meta route-note">Use amount for drop, collect, and garrison orders.</div>',
      '</div>',
      '</div>'
    ].join("") : '',
    routeEntries.length ? renderMiniList("Queued waypoints", routeEntries.map((entry, index) => {
      return [
        '<div class="selection-card nested-card route-waypoint-card">',
        '<div class="route-waypoint-header">',
        '<div><strong>' + (index + 1) + '. ' + escapeHtml(entry.name) + '</strong><span class="selection-meta">' + escapeHtml(describeWaypointOrder(entry.order)) + '</span></div>',
        carrier.ownerId === HUMAN_PLAYER_ID ? '<button class="micro-btn" data-action="remove-waypoint" data-id="' + carrier.id + '" data-index="' + index + '">Remove</button>' : '',
        '</div>',
        carrier.ownerId === HUMAN_PLAYER_ID ? [
          '<div class="route-order-grid compact-form-grid">',
          '<label class="field-stack"><span class="small-print">Action</span><select class="field-input" data-field="route-waypoint-type" data-id="' + carrier.id + '" data-index="' + index + '" id="routeWaypointType-' + carrier.id + '-' + index + '">' + renderWaypointOrderOptions(entry.order.type) + '</select></label>',
          '<label class="field-stack"><span class="small-print">Amount</span><input class="field-input" data-field="route-waypoint-amount" data-id="' + carrier.id + '" data-index="' + index + '" id="routeWaypointAmount-' + carrier.id + '-' + index + '" type="number" min="0" step="1" value="' + entry.order.amount + '"' + (waypointOrderUsesAmount(entry.order.type) ? '' : ' disabled') + '></label>',
          '<div class="selection-meta route-note">Waypoint ' + (index + 1) + ' is set to ' + escapeHtml(describeWaypointOrder(entry.order)) + '.</div>',
          '</div>'
        ].join("") : '',
        '</div>'
      ].join("");
    }).join("")) : '<div class="selection-meta">No queued waypoints.</div>',
    dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID ? '<div class="selection-meta">' + (carrier.launchQueued ? 'Launch queued for the next tick. Clear the route before then if you want to cancel it.' : 'Docked at ' + escapeHtml(dockedStar.name) + '. Transfer ships, set a waypoint order, then queue the route.') + '</div>' : '',
    '</div>'
  ].join("");
}

function renderInfraOverlay(freezeContent) {
  app.dom.infraOverlay.classList.toggle("hidden", !app.ui.overlayInfraOpen);
  app.dom.infraOverlay.setAttribute("aria-hidden", app.ui.overlayInfraOpen ? "false" : "true");
  if (!app.ui.overlayInfraOpen) {
    return;
  }
  if (freezeContent) {
    return;
  }
  app.dom.infraContent.innerHTML = renderEmpireBatchUpgradePanel(getPlayer(app.state, HUMAN_PLAYER_ID));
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
  const intel = getIntelState();
  const contacts = getIntelContacts();
  const focusTarget = intel.focusTargetId !== null ? getPlayer(app.state, intel.focusTargetId) : null;
  const players = app.state.players.slice().sort((first, second) => compareIntelProfiles(buildEmpireIntelProfile(first), buildEmpireIntelProfile(second)));
  return [
    '<div class="stats-overview-grid">',
    intelCard("Galactic Time", formatClock(app.state.clockHours)),
    intelCard("Next Cycle", app.state.productionCountdown + 'h'),
    intelCard("Focus", focusTarget ? focusTarget.name.split(' ')[0] : 'None'),
    intelCard("Contacts", contacts.length),
    '</div>',
    '<div class="stats-empire-grid">' + players.map((player) => renderEmpireStatsCard(player)).join("") + '</div>'
  ].join("");
}

function renderEmpireStatsCard(player) {
  const profile = buildEmpireIntelProfile(player);
  if (profile.exact) {
    return [
      '<div class="selection-card compact-card empire-stats-card">',
      '<div class="empire-stats-header">',
      '<div class="empire-stats-title"><span class="empire-color-chip" style="background:' + escapeHtml(player.color) + '; box-shadow: 0 0 0 1px ' + escapeHtml(hexToRgba(player.color, 0.32)) + ';"></span><div><strong>' + escapeHtml(player.name) + '</strong><span class="selection-meta">Command view - ' + escapeHtml(describeResearchPlan(player)) + '</span></div></div>',
      '<span class="pill-tag">Exact</span>',
      '</div>',
      '<div class="metrics-grid compact-metrics-grid">',
      metricBlock("Stars", profile.stats.stars),
      metricBlock("Ships", profile.stats.ships),
      metricBlock("Carriers", profile.stats.carriers),
      metricBlock("Economy", profile.stats.economy),
      metricBlock("Industry", profile.stats.industry),
      metricBlock("Science", profile.stats.science),
      '</div>',
      '<div class="stats-line-list">',
      statsLine("Credits", formatRate(profile.creditsCycle / PRODUCTION_CYCLE_HOURS) + ' / tick', profile.creditsCycle + ' / cycle'),
      statsLine("Ships", formatRate(profile.shipsCycle / PRODUCTION_CYCLE_HOURS) + ' / tick', formatRate(profile.shipsCycle) + ' / cycle'),
      statsLine("Research", formatRate(profile.researchCycle / PRODUCTION_CYCLE_HOURS) + ' / tick', formatRate(profile.researchCycle) + ' / cycle'),
      statsLine("Research Progress", player.researchFocus ? formatResearchProgress(player.researchProgress) + ' / ' + researchCostForTech(app.state, player.researchFocus, player.tech[player.researchFocus]) : 'Hidden', player.researchFocus ? 'Toward ' + titleCase(player.researchFocus) : 'Research hidden'),
      '</div>',
      '<div class="tech-pill-row">' + renderExactTechPills(player) + '</div>',
      '</div>'
    ].join("");
  }
  if (!profile.known) {
    return [
      '<div class="selection-card compact-card empire-stats-card">',
      '<div class="empire-stats-header">',
      '<div class="empire-stats-title"><span class="empire-color-chip" style="background:' + escapeHtml(player.color) + '; box-shadow: 0 0 0 1px ' + escapeHtml(hexToRgba(player.color, 0.18)) + ';"></span><div><strong>' + escapeHtml(player.name) + '</strong><span class="selection-meta">No confirmed intelligence yet.</span></div></div>',
      '<span class="pill-tag">Unknown</span>',
      '</div>',
      '<div class="metrics-grid compact-metrics-grid">',
      metricBlock("Stars", '?'),
      metricBlock("Ships", '?'),
      metricBlock("Carriers", '?'),
      metricBlock("Economy", '?'),
      metricBlock("Industry", '?'),
      metricBlock("Science", '?'),
      '</div>',
      '<div class="stats-line-list">',
      statsLine("Credits", 'Unknown', 'No estimate'),
      statsLine("Ships", 'Unknown', 'No estimate'),
      statsLine("Research", 'Unknown', 'No estimate'),
      statsLine("Research Clue", 'Unclear', 'Await contact or focused reads'),
      '</div>',
      '<div class="tech-pill-row"><span class="selection-meta">No confirmed tech profile.</span></div>',
      '</div>'
    ].join("");
  }
  return [
    '<div class="selection-card compact-card empire-stats-card">',
    '<div class="empire-stats-header">',
    '<div class="empire-stats-title"><span class="empire-color-chip" style="background:' + escapeHtml(player.color) + '; box-shadow: 0 0 0 1px ' + escapeHtml(hexToRgba(player.color, 0.18)) + ';"></span><div><strong>' + escapeHtml(player.name) + '</strong><span class="selection-meta">' + escapeHtml(profile.contact.focused ? 'Focused read' : 'Observed intel') + ' - ' + escapeHtml(describeIntelRecency(profile.contact.lastSeenHour, false)) + '</span></div></div>',
    '<span class="pill-tag">' + escapeHtml(profile.contact.focused ? 'Focused' : 'Observed') + '</span>',
    '</div>',
    '<div class="metrics-grid compact-metrics-grid">',
    metricBlock("Known Stars", profile.knownStars.length),
    metricBlock("Known Ships", profile.knownShips),
    metricBlock("Known Carriers", profile.knownCarriers.length),
    metricBlock("Known Eco", profile.knownEconomy),
    metricBlock("Known Ind", profile.knownIndustry),
    metricBlock("Known Sci", profile.knownScience),
    '</div>',
    '<div class="stats-line-list">',
    statsLine("Credits", formatIntelRangeForTick(profile.creditsCycleRange), formatIntelRangeForCycle(profile.creditsCycleRange)),
    statsLine("Ships", formatIntelRangeForTick(profile.shipsCycleRange), formatIntelRangeForCycle(profile.shipsCycleRange)),
    statsLine("Research", formatIntelRangeForTick(profile.researchCycleRange), formatIntelRangeForCycle(profile.researchCycleRange)),
    statsLine("Research Clue", describeResearchFocusEstimate(profile.contact.researchFocusEstimate), profile.contact.focused ? 'Focused estimate' : 'Background estimate'),
    '</div>',
    '<div class="tech-pill-row">' + renderEstimatedTechPills(profile.contact) + '</div>',
    '</div>'
  ].join("");
}

function renderTabs() {
  const buttons = app.dom.tabStrip.querySelectorAll(".tab-btn");
  for (let index = 0; index < buttons.length; index += 1) {
    buttons[index].classList.toggle("active", buttons[index].dataset.tab === app.ui.activeTab);
  }

  if (app.ui.activeTab === "empire") {
    renderEmpireTab();
  } else if (app.ui.activeTab === "overview") {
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

function renderEmpireTab() {
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const stats = human.stats;
  const stars = ownedStarsFor(app.state, HUMAN_PLAYER_ID).slice().sort((first, second) => first.name.localeCompare(second.name));
  const carriers = carriersForOwner(app.state, HUMAN_PLAYER_ID).slice().sort((first, second) => first.name.localeCompare(second.name));

  app.dom.tabContent.innerHTML = [
    '<div class="summary-grid compact-summary-grid">',
    metricCard("Stars", stats.stars),
    metricCard("Ships", stats.ships),
    metricCard("Carriers", stats.carriers),
    metricCard("Power", computePower(app.state, HUMAN_PLAYER_ID)),
    metricCard("Income", stats.economy + ' econ'),
    metricCard("Industry", stats.industry),
    metricCard("Science", stats.science),
    metricCard("Ships/tick", formatRate(shipsProducedPerTick(human, stats))),
    '</div>',
    renderCompactSection("Owned Stars", stars.length, stars.length ? stars.map((star) => {
      const localStrength = totalDefendingShipsAtStar(app.state, star);
      return '<button class="list-btn compact-list-btn" data-action="select-star" data-id="' + star.id + '"><strong>' + escapeHtml(star.name) + '</strong><span class="meta">' + localStrength + ' str | E' + star.economy + ' I' + star.industry + ' S' + star.science + ' | R' + naturalResourcesValue(star) + '</span></button>';
    }).join("") : '<div class="selection-meta">No stars controlled.</div>'),
    renderCompactSection("Carriers", carriers.length, carriers.length ? carriers.map((carrier) => {
      return '<button class="list-btn compact-list-btn" data-action="select-carrier" data-id="' + carrier.id + '"><strong>' + escapeHtml(carrier.name) + '</strong><span class="meta">' + carrier.ships + ' ships | ' + escapeHtml(describeCarrierLocation(app.state, carrier)) + '</span></button>';
    }).join("") : '<div class="selection-meta">No carriers commissioned.</div>')
  ].join("");
}

function renderOverviewTab() {
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const humanStats = human.stats;
  const settings = app.state && app.state.config && app.state.config.settings ? app.state.config.settings : {};
  const profile = getGalaxyProfilePreset((app.state && app.state.config && app.state.config.galaxyProfileResolved) || settings.galaxyProfile || 'custom');
  const archetype = formatMapArchetypeLabel(app.state && app.state.config ? app.state.config.mapArchetypeResolved : settings.mapArchetype);
  app.dom.tabContent.innerHTML = [
    '<div class="intel-grid compact-intel-grid">' +
      intelCard("Cycle", app.state.productionCountdown + 'h to credits') +
      intelCard("Ships", formatRate(shipsProducedPerTick(human, humanStats)) + ' / tick') +
      intelCard("Range", hyperspaceRange(human)) +
      intelCard("Scan", scanningRange(human)) +
      intelCard("Profile", profile.label) +
      intelCard("Research", describeResearchPlan(human)) +
    '</div>',
    '<div class="selection-card compact-card">' +
      '<div class="panel-heading compact-inline-heading"><span>Operations</span><div class="panel-tools"><button class="micro-btn" data-action="open-infra">Infrastructure</button></div></div>' +
      '<div class="selection-meta">You control ' + humanStats.stars + ' stars with ' + humanStats.ships + ' ships total. Use the infrastructure popup for empire-wide spending without keeping that panel on screen.</div>' +
      '<div class="selection-meta">Galaxy profile: ' + escapeHtml(profile.label) + ' - Resolved archetype: ' + escapeHtml(archetype) + '.</div>' +
    '</div>',
    '<div class="selection-card compact-card"><strong class="selection-title">Recent Orders</strong>' +
      app.state.messages.slice(0, 6).map((entry) => {
        return '<div class="log-entry compact-log-entry"><div class="log-time">' + escapeHtml(formatClock(entry.hour)) + '</div><div>' + escapeHtml(entry.text) + '</div></div>';
      }).join("") +
    '</div>'
  ].join("");
}

function formatMapArchetypeLabel(type) {
  if (type === 'ring') {
    return 'Ring Galaxy';
  }
  if (type === 'twin_core') {
    return 'Twin Core';
  }
  if (type === 'archipelago') {
    return 'Archipelago';
  }
  return titleCase(String(type || 'random').replace(/_/g, ' '));
}

function terrainTypeDisplay(type) {
  if (type === 'warp_current') {
    return 'Warp Current';
  }
  if (type === 'sparse_void') {
    return 'Sparse Void';
  }
  if (type === 'nebula') {
    return 'Nebula';
  }
  return titleCase(String(type || 'terrain').replace(/_/g, ' '));
}

function describeStarTerrain(star) {
  const regionIds = Array.isArray(star && star.terrainRegionIds) ? star.terrainRegionIds : [];
  if (!regionIds.length) {
    return '';
  }
  const terrainRegions = Array.isArray(app.state.terrainRegions) ? app.state.terrainRegions : [];
  const regionsById = {};
  const seenLabels = {};
  terrainRegions.forEach((region) => {
    regionsById[region.id] = region;
  });
  return regionIds.map((regionId) => {
    const region = regionsById[regionId];
    return region ? terrainTypeDisplay(region.type) : '';
  }).filter((label) => {
    if (!label || seenLabels[label]) {
      return false;
    }
    seenLabels[label] = true;
    return true;
  }).join(', ');
}

function renderEmpireBatchUpgradePanel(human) {
  const budgetValue = escapeHtml(app.ui.empireBatchUpgradeBudget || "100");
  return [
    '<div class="selection-card compact-card">',
    '<strong class="selection-title">Empire Infrastructure</strong>',
    '<div class="selection-meta">Enter a credit budget, then buy the cheapest available points across all owned stars for the infrastructure type you choose.</div>',
    '<div class="route-order-grid compact-form-grid">',
    '<label class="field-stack grid-span-full"><span class="small-print">Spend up to</span><input class="field-input" data-field="empire-batch-upgrade-budget" id="empireBatchUpgradeBudget" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="' + budgetValue + '"></label>',
    '<div class="selection-meta grid-span-full">Current cheapest: Economy ' + cheapestEmpireUpgradeCost(human, "economy") + ' | Industry ' + cheapestEmpireUpgradeCost(human, "industry") + ' | Science ' + cheapestEmpireUpgradeCost(human, "science") + '.</div>',
    '</div>',
    '<div class="action-grid compact-action-grid">',
    actionButton("batch-upgrade-empire", "Batch Economy", { field: "economy" }, true),
    actionButton("batch-upgrade-empire", "Batch Industry", { field: "industry" }, true),
    actionButton("batch-upgrade-empire", "Batch Science", { field: "science" }, true),
    '</div>',
    '</div>'
  ].join("");
}

function cheapestEmpireUpgradeCost(human, field) {
  const stars = ownedStarsFor(app.state, HUMAN_PLAYER_ID);
  let bestCost = Infinity;
  for (let index = 0; index < stars.length; index += 1) {
    const cost = configuredUpgradeCost(app.state, stars[index], field, human);
    if (cost < bestCost) {
      bestCost = cost;
    }
  }
  return isFinite(bestCost) ? String(bestCost) : "n/a";
}

function renderTechTab() {
  const player = getPlayer(app.state, HUMAN_PLAYER_ID);
  const stats = player.stats || computePlayerStats(app.state, HUMAN_PLAYER_ID);
  const researchPerTick = researchProducedPerTick(app.state, player, stats);
  const researchPerCycle = researchProducedPerCycle(app.state, player, stats);
  app.dom.tabContent.innerHTML = [
    '<div class="selection-card compact-card"><strong class="selection-title">Research Control</strong><div class="selection-meta">Active: ' + escapeHtml(titleCase(player.researchFocus)) + ' - Next queued: ' + escapeHtml(player.queuedResearchFocus ? titleCase(player.queuedResearchFocus) : 'None') + '</div><div class="selection-meta">Rate: ' + escapeHtml(formatRate(researchPerTick)) + ' / tick - ' + escapeHtml(formatRate(researchPerCycle)) + ' / cycle</div></div>',
    TECHS.map((tech) => {
      const level = player.tech[tech.id];
      const techEnabled = isTechEnabled(app.state, tech.id);
      const focus = player.researchFocus === tech.id;
      const queued = player.queuedResearchFocus === tech.id;
      const cost = researchCostForTech(app.state, tech.id, level);
      const progress = focus && cost > 0 ? Math.min(100, Math.round(player.researchProgress / cost * 100)) : 0;
      const status = !techEnabled ? 'Disabled for this room' : focus ? 'Active research' : queued ? 'Queued next' : 'Next cost ' + cost;
      const queueAction = techEnabled && !focus
        ? (queued
          ? '<button class="action-btn" data-action="clear-research-queue" data-tech="' + tech.id + '">Clear Queue</button>'
          : '<button class="action-btn" data-action="queue-research" data-tech="' + tech.id + '">Queue Next</button>')
        : '';
      const focusDisabled = focus || !techEnabled;
      return '<div class="tech-row compact-card"><strong>' + escapeHtml(tech.name) + ' - L' + level + '</strong><div class="selection-meta">' + escapeHtml(tech.description) + '</div>' +
        (focus && techEnabled ? '<div class="progress-track"><div class="progress-fill" style="width:' + progress + '%"></div></div>' : '') +
        '<div class="tech-actions"><span class="pill-tag">' + status + '</span><button class="action-btn ' + (focusDisabled ? '' : 'primary') + '" data-action="set-research" data-tech="' + tech.id + '"' + (focusDisabled ? ' disabled' : '') + '>' + (focus ? 'Researching' : techEnabled ? 'Focus Now' : 'Unavailable') + '</button>' + queueAction + '</div></div>';
    }).join("")
  ].join("");
}

function renderDiplomacyTab() {
  const subtabs = [
    { id: "relations", label: "Relations" },
    { id: "mail", label: "Mail" },
    { id: "bulletin", label: "Bulletin" }
  ];
  const activeSubtab = app.ui.diplomacySubtab || "relations";
  let body = "";
  if (activeSubtab === "mail") {
    body = renderDiplomacyMail();
  } else if (activeSubtab === "bulletin") {
    body = renderDiplomacyBulletin();
  } else {
    body = renderDiplomacyRelations();
  }
  app.dom.tabContent.innerHTML = [
    '<div class="selection-card compact-card diplomacy-shell-card">' +
      '<div class="panel-heading compact-inline-heading"><span>Diplomatic Exchange</span><span class="selection-meta">Private mail, alliance offers, scanner sharing, gifts, and public broadcasts.</span></div>' +
      '<div class="tab-substrip">' + subtabs.map((tab) => {
        return '<button class="micro-btn' + (tab.id === activeSubtab ? ' active' : '') + '" data-action="set-diplomacy-subtab" data-tab="' + tab.id + '">' + escapeHtml(tab.label) + '</button>';
      }).join("") + '</div>' +
    '</div>',
    body
  ].join("");
}

function renderDiplomacyRelations() {
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const incoming = getIncomingAllianceRequests(app.state, HUMAN_PLAYER_ID);
  const outgoing = getOutgoingAllianceRequests(app.state, HUMAN_PLAYER_ID);
  const cards = [];
  const settings = app.state.config && app.state.config.settings ? app.state.config.settings : null;
  for (let index = 0; index < app.state.players.length; index += 1) {
    if (index === HUMAN_PLAYER_ID) {
      continue;
    }
    const other = getPlayer(app.state, index);
    const relationKey = human.relations[index];
    const relation = RELATIONS[relationKey];
    const tradeOpen = canTradeWithPlayer(app.state, HUMAN_PLAYER_ID, index);
    const allianceEnabled = !settings || settings.formalAlliances !== false;
    const ceasefire = hostilityNoticeRemaining(app.state, HUMAN_PLAYER_ID, index);
    const incomingRequest = incoming.find((request) => request.fromId === index);
    const outgoingRequest = outgoing.find((request) => request.toId === index);
    const giftDraft = app.ui.diplomacyGiftDrafts[String(index)] || "25";
    const availableTechs = TECHS.filter((tech) => human.tech[tech.id] > other.tech[tech.id] && isTechEnabled(app.state, tech.id));
    const selectedTech = app.ui.diplomacyTechDrafts[String(index)] || human.researchFocus || (availableTechs[0] ? availableTechs[0].id : "weapons");
    const scanConfig = getScanSharingConfig(app.state, HUMAN_PLAYER_ID, index);
    const ownedStars = ownedStarsFor(app.state, HUMAN_PLAYER_ID).slice().sort((first, second) => first.name.localeCompare(second.name));
    const selectedStars = scanConfig.mode === "all" ? ownedStars.map((star) => star.id) : scanConfig.starIds;
    const meta = 'Power ' + computePower(app.state, index) + ' - Trust ' + Math.round(human.trust[index] * 100) + '%' + (ceasefire > 0 ? ' - Hostilities in ' + ceasefire + 'h' : '');
    const allianceButton = incomingRequest
      ? actionButton("respond-alliance-request", "Accept Alliance", { id: incomingRequest.id, accept: true }, true) + actionButton("respond-alliance-request", "Decline", { id: incomingRequest.id, accept: false }, true)
      : outgoingRequest
        ? '<span class="pill-tag">Alliance request pending</span>'
        : actionButton("request-alliance", relationKey === "alliance" ? "Allied" : "Request Alliance", { id: index }, allianceEnabled && relationKey !== "alliance");
    cards.push(
      '<div class="diplomacy-card compact-card diplomacy-detail-card">' +
        '<div class="diplomacy-header-row"><div><strong>' + escapeHtml(other.name) + '</strong><div class="diplomacy-meta">' + escapeHtml(meta) + '</div></div><span class="relation-pill" style="border-color:' + relation.color + '; color:' + relation.color + '">' + relation.name + '</span></div>' +
        '<div class="diplomacy-actions compact-diplomacy-actions">' +
          actionButton("set-relation", "War", { id: index, relation: "war" }, relationKey !== "war") +
          actionButton("set-relation", "Truce", { id: index, relation: "truce" }, relationKey !== "truce") +
          allianceButton +
        '</div>' +
        '<div class="diplomacy-split-grid">' +
          '<div class="diplomacy-tool-block">' +
            '<strong class="small-section-title">Send Gift</strong>' +
            '<div class="inline-form-row">' +
              '<input class="field-input compact-field-input" data-field="diplomacy-gift-amount" data-id="' + index + '" id="diplomacyGift-' + index + '" type="text" inputmode="numeric" pattern="[0-9]*" value="' + escapeHtml(giftDraft) + '">' +
              actionButton("send-credits", tradeOpen ? "Send" : "Locked", { id: index }, tradeOpen) +
            '</div>' +
          '</div>' +
          '<div class="diplomacy-tool-block">' +
            '<strong class="small-section-title">Share Tech</strong>' +
            '<div class="inline-form-row">' +
              '<select class="field-input compact-field-input" data-field="diplomacy-tech" data-id="' + index + '" id="diplomacyTech-' + index + '">' + TECHS.map((tech) => {
                const shareable = human.tech[tech.id] > other.tech[tech.id] && isTechEnabled(app.state, tech.id);
                return '<option value="' + tech.id + '"' + (selectedTech === tech.id ? ' selected' : '') + (shareable ? '' : ' disabled') + '>' + escapeHtml(tech.name + ' L' + human.tech[tech.id] + ' -> ' + other.tech[tech.id]) + '</option>';
              }).join("") + '</select>' +
              actionButton("share-tech", relationKey === "alliance" && tradeOpen && availableTechs.length ? 'Share ' + techShareCost(app.state, HUMAN_PLAYER_ID, index, selectedTech) : 'Locked', { id: index, tech: selectedTech }, relationKey === "alliance" && tradeOpen && availableTechs.length > 0) +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="diplomacy-scan-block">' +
          '<div class="diplomacy-header-row"><strong class="small-section-title">Shared Scanners</strong><span class="selection-meta">' + escapeHtml(scanConfig.mode === 'all' ? 'All owned stars' : (selectedStars.length + ' selected')) + '</span></div>' +
          '<div class="diplomacy-actions compact-diplomacy-actions">' +
            actionButton("set-scan-sharing-all", "Share All", { id: index }, ownedStars.length > 0) +
            actionButton("clear-scan-sharing", "Clear", { id: index }, true) +
          '</div>' +
          '<div class="scan-chip-grid">' + (ownedStars.length ? ownedStars.map((star) => {
            const active = scanConfig.mode === 'all' || selectedStars.includes(star.id);
            return '<button class="scan-chip' + (active ? ' active' : '') + '" data-action="toggle-scan-sharing-star" data-id="' + index + '" data-star-id="' + star.id + '">' + escapeHtml(star.name) + '</button>';
          }).join("") : '<div class="selection-meta">No owned stars available.</div>') + '</div>' +
        '</div>' +
      '</div>'
    );
  }
  return cards.join("");
}

function renderDiplomacyMail() {
  const threads = getMailThreadsForPlayer(app.state, HUMAN_PLAYER_ID);
  const selectedThreadId = getMailThread(app.state, app.ui.diplomacySelectedThreadId) ? app.ui.diplomacySelectedThreadId : (threads[0] ? threads[0].id : null);
  app.ui.diplomacySelectedThreadId = selectedThreadId;
  const selectedThread = selectedThreadId !== null ? getMailThread(app.state, selectedThreadId) : null;
  const players = app.state.players.filter((player) => player.id !== HUMAN_PLAYER_ID && !player.defeated);
  const selectedPlayerNames = players.filter((player) => app.ui.diplomacyComposeParticipants[String(player.id)]).map((player) => player.name);
  const recipientSummary = selectedPlayerNames.length ? (selectedPlayerNames.length > 2 ? (selectedPlayerNames.slice(0, 2).join(', ') + ' +' + (selectedPlayerNames.length - 2) + ' more') : selectedPlayerNames.join(', ')) : 'Choose recipients';

  return [
    '<div class="mail-layout">' +
      '<div class="selection-card compact-card mail-thread-card">' +
        '<strong class="selection-title">Threads</strong>' +
        '<div class="mail-thread-list scroll-list">' + (threads.length ? threads.map((thread) => {
          const otherNames = thread.participantIds.filter((participantId) => participantId !== HUMAN_PLAYER_ID).map((participantId) => getPlayer(app.state, participantId).name).join(', ');
          const lastMessage = thread.messages.length ? thread.messages[thread.messages.length - 1].text : '';
          return '<button class="list-btn compact-list-btn mail-thread-btn' + (thread.id === selectedThreadId ? ' active' : '') + '" data-action="select-mail-thread" data-id="' + thread.id + '"><strong>' + escapeHtml(thread.subject) + '</strong><span class="meta">' + escapeHtml(otherNames || 'Solo channel') + ' - ' + escapeHtml(lastMessage.slice(0, 52) || 'No messages yet') + '</span></button>';
        }).join('') : '<div class="selection-meta">No private threads yet.</div>') + '</div>' +
      '</div>' +
      '<div class="selection-card compact-card mail-conversation-card">' +
        (selectedThread ? renderMailConversation(selectedThread) : '<strong class="selection-title">Conversation</strong><div class="selection-meta">Select or create a thread to start writing.</div>') +
      '</div>' +
    '</div>',
    '<div class="selection-card compact-card">' +
      '<strong class="selection-title">Start New Thread</strong>' +
      '<div class="selection-meta">Choose one or more empires, add a subject if you like, and open a private channel.</div>' +
      '<details class="mail-recipient-dropdown">' +
        '<summary class="mail-recipient-summary"><span class="small-print">Recipients</span><strong>' + escapeHtml(recipientSummary) + '</strong></summary>' +
        '<div class="mail-recipient-menu">' + players.map((player) => {
          const active = !!app.ui.diplomacyComposeParticipants[String(player.id)];
          return '<label class="mail-recipient-option"><input type="checkbox" data-field="diplomacy-mail-participant" value="' + player.id + '"' + (active ? ' checked' : '') + '><span>' + escapeHtml(player.name) + '</span></label>';
        }).join('') + '</div>' +
      '</details>' +
      '<div class="route-order-grid compact-form-grid">' +
        '<label class="field-stack grid-span-full"><span class="small-print">Subject</span><input class="field-input" data-field="diplomacy-mail-subject" id="diplomacyMailSubject" type="text" maxlength="72" value="' + escapeHtml(app.ui.diplomacyComposeSubject || '') + '"></label>' +
        '<label class="field-stack grid-span-full"><span class="small-print">Opening message</span><textarea class="field-input diplomacy-textarea" data-field="diplomacy-mail-body" id="diplomacyMailBody">' + escapeHtml(app.ui.diplomacyComposeBody || '') + '</textarea></label>' +
      '</div>' +
      '<div class="diplomacy-actions compact-diplomacy-actions">' + actionButton("create-mail-thread", "Open Thread", {}, true) + '</div>' +
    '</div>'
  ].join('');
}

function renderMailConversation(thread) {
  const participants = thread.participantIds.map((participantId) => getPlayer(app.state, participantId).name).join(', ');
  const replyDraft = app.ui.diplomacyReplyDrafts[String(thread.id)] || '';
  return '<strong class="selection-title">' + escapeHtml(thread.subject) + '</strong>' +
    '<div class="selection-meta">Participants: ' + escapeHtml(participants) + '</div>' +
    '<div class="mail-message-list scroll-list">' + thread.messages.map((message) => {
      const author = getPlayer(app.state, message.authorId);
      return '<div class="mail-message-card"><div class="diplomacy-header-row"><strong>' + escapeHtml(author ? author.name : 'Unknown') + '</strong><span class="selection-meta">' + escapeHtml(formatClock(message.hour)) + '</span></div><div>' + escapeHtml(message.text) + '</div></div>';
    }).join('') + '</div>' +
    '<div class="route-order-grid compact-form-grid">' +
      '<label class="field-stack grid-span-full"><span class="small-print">Reply</span><textarea class="field-input diplomacy-textarea" data-field="diplomacy-reply-body" data-id="' + thread.id + '" id="diplomacyReply-' + thread.id + '">' + escapeHtml(replyDraft) + '</textarea></label>' +
    '</div>' +
    '<div class="diplomacy-actions compact-diplomacy-actions">' + actionButton("reply-mail-thread", "Send Reply", { id: thread.id }, true) + '</div>';
}

function renderDiplomacyBulletin() {
  return [
    '<div class="selection-card compact-card">' +
      '<strong class="selection-title">Galactic Bulletin</strong>' +
      '<div class="selection-meta">Broadcast a public message to every empire. System news also appears here, but alliances stay off the record.</div>' +
      '<div class="route-order-grid compact-form-grid">' +
        '<label class="field-stack grid-span-full"><span class="small-print">Broadcast</span><textarea class="field-input diplomacy-textarea" data-field="diplomacy-bulletin-text" id="diplomacyBulletinText">' + escapeHtml(app.ui.diplomacyBulletinDraft || '') + '</textarea></label>' +
      '</div>' +
      '<div class="diplomacy-actions compact-diplomacy-actions">' + actionButton("post-bulletin", "Post Bulletin", {}, true) + '</div>' +
    '</div>',
    '<div class="selection-card compact-card">' +
      '<strong class="selection-title">News Feed</strong>' +
      '<div class="bulletin-list scroll-list">' + (app.state.bulletins && app.state.bulletins.length ? app.state.bulletins.map((entry) => {
        const author = entry.authorId === null || entry.authorId === undefined ? null : getPlayer(app.state, entry.authorId);
        return '<div class="bulletin-entry"><div class="diplomacy-header-row"><strong>' + escapeHtml(author ? author.name : 'Galactic News') + '</strong><span class="selection-meta">' + escapeHtml(formatClock(entry.hour)) + ' - ' + escapeHtml(entry.category === 'player' ? 'Broadcast' : 'News') + '</span></div><div>' + escapeHtml(entry.text) + '</div></div>';
      }).join('') : '<div class="selection-meta">No bulletins yet.</div>') + '</div>' +
    '</div>'
  ].join('');
}

function renderIntelTab() {
  const intel = getIntelState();
  const contacts = getIntelContacts();
  const focusTarget = intel.focusTargetId !== null ? getPlayer(app.state, intel.focusTargetId) : null;
  const subtabs = [
    { id: 'ledger', label: 'Empire Ledger' },
    { id: 'contacts', label: 'Empire Contacts' },
    { id: 'tech', label: 'Tech Estimates' },
    { id: 'stars', label: 'Stars' },
    { id: 'carriers', label: 'Carriers' }
  ];
  let body = '';
  if (app.ui.intelSubtab === 'contacts') {
    body = renderIntelContactsSubtab();
  } else if (app.ui.intelSubtab === 'tech') {
    body = renderIntelTechSubtab();
  } else if (app.ui.intelSubtab === 'stars') {
    body = renderIntelStarsSubtab();
  } else if (app.ui.intelSubtab === 'carriers') {
    body = renderIntelCarriersSubtab();
  } else {
    body = renderIntelLedgerSubtab();
  }

  app.dom.tabContent.innerHTML = [
    '<div class="selection-card compact-card diplomacy-shell-card">' +
      '<div class="panel-heading compact-inline-heading"><span>Intelligence Board</span><span class="selection-meta">Last confirmed contacts, focused estimates, and remembered sightings.</span></div>' +
      '<div class="intel-grid compact-intel-grid">' +
        intelCard('Focus', focusTarget ? focusTarget.name.split(' ')[0] : 'None') +
        intelCard('Retask', describeIntelFocusStatus(intel)) +
        intelCard('Contacts', contacts.length) +
        intelCard('Recon', describeIntelReconStatus(intel)) +
        intelCard('Stars Logged', intel.stars.length) +
        intelCard('Carriers Logged', intel.carriers.length) +
      '</div>' +
      '<div class="tab-substrip">' + subtabs.map((tab) => {
        return '<button class="micro-btn' + (tab.id === (app.ui.intelSubtab || 'ledger') ? ' active' : '') + '" data-action="set-intel-subtab" data-tab="' + tab.id + '">' + escapeHtml(tab.label) + '</button>';
      }).join('') + '</div>' +
    '</div>',
    body
  ].join('');
}

function getIntelState() {
  return app.state.intel || { focusTargetId: null, focusCooldownHours: 0, focusReadyInHours: 0, reconCost: 0, reconCooldownHours: 0, reconReadyInHours: 0, reports: [], launchAlerts: [], stars: [], carriers: [], players: [] };
}

function getIntelContacts() {
  return getIntelState().players.filter((entry) => entry.playerId !== HUMAN_PLAYER_ID);
}

function getIntelContactEntry(playerId) {
  return getIntelContacts().find((entry) => entry.playerId === playerId) || null;
}

function knownIntelStarsForPlayer(playerId) {
  return getIntelState().stars.filter((entry) => entry.ownerId === playerId);
}

function knownIntelCarriersForPlayer(playerId) {
  return getIntelState().carriers.filter((entry) => entry.ownerId === playerId);
}

function compareIntelProfiles(first, second) {
  if (first.exact !== second.exact) {
    return first.exact ? -1 : 1;
  }
  if (first.known !== second.known) {
    return first.known ? -1 : 1;
  }
  if ((first.contact && first.contact.focused) !== (second.contact && second.contact.focused)) {
    return first.contact && first.contact.focused ? -1 : 1;
  }
  return String(first.player.name || '').localeCompare(String(second.player.name || ''));
}

function estimateOutputRange(total, estimate, base, step) {
  if (total <= 0) {
    return { low: 0, high: 0 };
  }
  if (!estimate) {
    return null;
  }
  return {
    low: total * (base + estimate.low * step),
    high: total * (base + estimate.high * step)
  };
}

function formatIntelRange(low, high) {
  if (low === null || low === undefined || high === null || high === undefined) {
    return 'Unknown';
  }
  if (Math.abs(low - high) < 0.001) {
    return formatRate(high);
  }
  return formatRate(low) + '-' + formatRate(high);
}

function formatIntelRangeForTick(range) {
  if (!range) {
    return 'Unknown';
  }
  return formatIntelRange(range.low / PRODUCTION_CYCLE_HOURS, range.high / PRODUCTION_CYCLE_HOURS) + ' / tick';
}

function formatIntelRangeForCycle(range) {
  if (!range) {
    return 'No estimate';
  }
  return formatIntelRange(range.low, range.high) + ' / cycle';
}

function buildEmpireIntelProfile(player) {
  if (player.id === HUMAN_PLAYER_ID) {
    const stats = player.stats || computePlayerStats(app.state, player.id);
    return {
      player,
      exact: true,
      known: true,
      stats,
      creditsCycle: stats.economy * (6 + player.tech.banking * 2),
      shipsCycle: shipsProducedPerCycle(player, stats),
      researchCycle: researchProducedPerCycle(app.state, player, stats),
      contact: null
    };
  }
  const contact = getIntelContactEntry(player.id);
  if (!contact) {
    return { player, exact: false, known: false, contact: null };
  }
  const knownStars = knownIntelStarsForPlayer(player.id);
  const knownCarriers = knownIntelCarriersForPlayer(player.id);
  const knownShips = knownStars.reduce((total, entry) => total + entry.ships, 0) + knownCarriers.reduce((total, entry) => total + entry.ships, 0);
  const knownEconomy = knownStars.reduce((total, entry) => total + entry.economy, 0);
  const knownIndustry = knownStars.reduce((total, entry) => total + entry.industry, 0);
  const knownScience = knownStars.reduce((total, entry) => total + entry.science, 0);
  const techEstimates = contact.techEstimates || {};
  const experimentationEstimate = isTechEnabled(app.state, 'experimentation') ? techEstimates.experimentation : { low: 0, high: 0 };
  return {
    player,
    exact: false,
    known: true,
    contact,
    knownStars,
    knownCarriers,
    knownShips,
    knownEconomy,
    knownIndustry,
    knownScience,
    creditsCycleRange: estimateOutputRange(knownEconomy, techEstimates.banking, 6, 2),
    shipsCycleRange: estimateOutputRange(knownIndustry, techEstimates.manufacturing, 2, 1),
    researchCycleRange: estimateOutputRange(knownScience, experimentationEstimate, 2, 1)
  };
}

function renderExactTechPills(player) {
  return TECHS.map((tech) => '<span class="pill-tag">' + tech.name.charAt(0) + String(player.tech[tech.id]) + '</span>').join('');
}

function renderEstimatedTechPills(contact) {
  const estimates = (contact && contact.techEstimates) || {};
  const pills = TECHS.map((tech) => formatTechEstimatePill(tech, estimates[tech.id])).filter(Boolean);
  return pills.length ? pills.join('') : '<span class="selection-meta">No enabled tech estimates for this room.</span>';
}

function renderIntelLedgerSubtab() {
  const players = app.state.players.slice().sort((first, second) => compareIntelProfiles(buildEmpireIntelProfile(first), buildEmpireIntelProfile(second)));
  return '<div class="selection-card compact-card">' +
    '<div class="compact-section-header"><strong>Empire Ledger</strong><span class="pill-tag">' + players.length + '</span></div>' +
    '<div class="selection-meta">Self entries stay exact. Other empires only show what your last confirmed intel can support.</div>' +
    '<div class="compact-list">' + players.map((player) => renderIntelLedgerRow(player)).join('') + '</div>' +
  '</div>';
}

function renderIntelContactsSubtab() {
  const intel = getIntelState();
  const contacts = getIntelContacts();
  return '<div class="selection-card compact-card">' +
    '<div class="compact-section-header"><strong>Empire Contacts</strong><span class="pill-tag">' + contacts.length + '</span></div>' +
    '<div class="selection-meta">Choose one rival to monitor closely. Focus improves the reliability of your passive tech readouts.</div>' +
    '<div class="selection-meta">Focus retasking is ' + escapeHtml(describeIntelFocusStatus(intel).toLowerCase()) + ' and can only happen once per production cycle.</div>' +
    '<div class="compact-list">' + (contacts.length ? contacts.map((entry) => renderIntelContactRow(entry)).join('') : '<div class="selection-meta">No foreign contacts logged yet.</div>') + '</div>' +
  '</div>';
}

function renderIntelTechSubtab() {
  const contacts = getIntelContacts();
  return '<div class="selection-card compact-card">' +
    '<div class="compact-section-header"><strong>Tech Estimates</strong><span class="pill-tag">' + contacts.length + '</span></div>' +
    '<div class="selection-meta">Focused empires get tighter ranges and a likely research clue. Everyone else stays fuzzy.</div>' +
    '<div class="compact-list">' + (contacts.length ? contacts.map((entry) => renderIntelEstimateRow(entry)).join('') : '<div class="selection-meta">No tech estimates available yet.</div>') + '</div>' +
  '</div>';
}

function renderIntelStarsSubtab() {
  const intel = getIntelState();
  const filters = app.ui.intelFilters.stars;
  const filtered = intel.stars.filter((entry) => matchesIntelStarFilters(entry, filters));
  return '<div class="selection-card compact-card">' +
    '<div class="panel-heading compact-inline-heading"><span>Observed Stars</span><div class="panel-tools"><button class="micro-btn" data-action="clear-intel-filters" data-section="stars">Clear Filters</button></div></div>' +
    '<div class="selection-meta">Filter remembered stars by last known name, owner, infrastructure, resources, or current visibility.</div>' +
    '<div class="selection-meta">Recon Sweep costs ' + intel.reconCost + ' credits and is ' + escapeHtml(describeIntelReconStatus(intel).toLowerCase()) + '.</div>' +
    (intel.reports.length ? '<div class="compact-section-header"><strong>Recent Recon Reports</strong><span class="pill-tag">' + intel.reports.length + '</span></div><div class="compact-list">' + intel.reports.map((entry) => renderIntelReconReportRow(entry)).join('') + '</div>' : '<div class="selection-meta">No recon reports recorded yet. Use Recon Sweep on a visible star to survey its sector.</div>') +
    renderIntelStarFilterFields(filters) +
    '<div class="compact-section-header"><strong>Matches</strong><span class="pill-tag">' + filtered.length + ' / ' + intel.stars.length + '</span></div>' +
    '<div class="compact-list">' + (filtered.length ? filtered.map((entry) => renderIntelStarRow(entry)).join('') : '<div class="selection-meta">No stars match the current filters.</div>') + '</div>' +
  '</div>';
}

function renderIntelCarriersSubtab() {
  const intel = getIntelState();
  const filters = app.ui.intelFilters.carriers;
  const filtered = intel.carriers.filter((entry) => matchesIntelCarrierFilters(entry, filters));
  return '<div class="selection-card compact-card">' +
    '<div class="panel-heading compact-inline-heading"><span>Carrier Sightings</span><div class="panel-tools"><button class="micro-btn" data-action="clear-intel-filters" data-section="carriers">Clear Filters</button></div></div>' +
    '<div class="selection-meta">Filter remembered carriers by name, owner, status, ship count, or whether they are visible now.</div>' +
    (intel.launchAlerts.length ? '<div class="compact-section-header"><strong>Launch Alerts</strong><span class="pill-tag">' + intel.launchAlerts.length + '</span></div><div class="compact-list">' + intel.launchAlerts.map((entry) => renderIntelLaunchAlertRow(entry)).join('') + '</div>' : '<div class="selection-meta">No passive launch alerts recorded yet.</div>') +
    renderIntelCarrierFilterFields(filters) +
    '<div class="compact-section-header"><strong>Matches</strong><span class="pill-tag">' + filtered.length + ' / ' + intel.carriers.length + '</span></div>' +
    '<div class="compact-list">' + (filtered.length ? filtered.map((entry) => renderIntelCarrierRow(entry)).join('') : '<div class="selection-meta">No carriers match the current filters.</div>') + '</div>' +
  '</div>';
}

function renderIntelOwnerOptions(selectedValue, includeUnclaimed) {
  const options = ['<option value="all"' + (selectedValue === 'all' ? ' selected' : '') + '>All owners</option>'];
  if (includeUnclaimed) {
    options.push('<option value="unclaimed"' + (selectedValue === 'unclaimed' ? ' selected' : '') + '>Unclaimed</option>');
  }
  app.state.players.forEach((player) => {
    const value = String(player.id);
    options.push('<option value="' + value + '"' + (selectedValue === value ? ' selected' : '') + '>' + escapeHtml(player.name) + '</option>');
  });
  return options.join('');
}

function renderIntelStarFilterFields(filters) {
  return '<div class="route-order-grid compact-form-grid">' +
    '<label class="field-stack"><span class="small-print">Name</span><input class="field-input compact-field-input" data-field="intel-star-filter-name" data-live-render="true" id="intelStarFilterName" type="text" value="' + escapeHtml(filters.name || '') + '"></label>' +
    '<label class="field-stack"><span class="small-print">Owner</span><select class="field-input compact-field-input" data-field="intel-star-filter-owner" data-live-render="true" id="intelStarFilterOwner">' + renderIntelOwnerOptions(filters.owner || 'all', true) + '</select></label>' +
    '<label class="field-stack"><span class="small-print">Min Infra</span><input class="field-input compact-field-input" data-field="intel-star-filter-infra-min" data-live-render="true" id="intelStarFilterInfraMin" type="text" inputmode="numeric" pattern="[0-9]*" value="' + escapeHtml(filters.infraMin || '') + '"></label>' +
    '<label class="field-stack"><span class="small-print">Min Resources</span><input class="field-input compact-field-input" data-field="intel-star-filter-resources-min" data-live-render="true" id="intelStarFilterResourcesMin" type="text" inputmode="numeric" pattern="[0-9]*" value="' + escapeHtml(filters.resourcesMin || '') + '"></label>' +
    '<label class="field-stack"><span class="small-print">Visibility</span><select class="field-input compact-field-input" data-field="intel-star-filter-visibility" data-live-render="true" id="intelStarFilterVisibility">' +
      '<option value="all"' + ((filters.visibility || 'all') === 'all' ? ' selected' : '') + '>All</option>' +
      '<option value="visible"' + (filters.visibility === 'visible' ? ' selected' : '') + '>Visible now</option>' +
      '<option value="hidden"' + (filters.visibility === 'hidden' ? ' selected' : '') + '>Last seen only</option>' +
    '</select></label>' +
  '</div>';
}

function renderIntelCarrierFilterFields(filters) {
  return '<div class="route-order-grid compact-form-grid">' +
    '<label class="field-stack"><span class="small-print">Name</span><input class="field-input compact-field-input" data-field="intel-carrier-filter-name" data-live-render="true" id="intelCarrierFilterName" type="text" value="' + escapeHtml(filters.name || '') + '"></label>' +
    '<label class="field-stack"><span class="small-print">Owner</span><select class="field-input compact-field-input" data-field="intel-carrier-filter-owner" data-live-render="true" id="intelCarrierFilterOwner">' + renderIntelOwnerOptions(filters.owner || 'all', false) + '</select></label>' +
    '<label class="field-stack"><span class="small-print">Status</span><select class="field-input compact-field-input" data-field="intel-carrier-filter-status" data-live-render="true" id="intelCarrierFilterStatus">' +
      '<option value="all"' + ((filters.status || 'all') === 'all' ? ' selected' : '') + '>All</option>' +
      '<option value="docked"' + (filters.status === 'docked' ? ' selected' : '') + '>Docked</option>' +
      '<option value="transit"' + (filters.status === 'transit' ? ' selected' : '') + '>Transit</option>' +
    '</select></label>' +
    '<label class="field-stack"><span class="small-print">Min Ships</span><input class="field-input compact-field-input" data-field="intel-carrier-filter-ships-min" data-live-render="true" id="intelCarrierFilterShipsMin" type="text" inputmode="numeric" pattern="[0-9]*" value="' + escapeHtml(filters.shipsMin || '') + '"></label>' +
    '<label class="field-stack"><span class="small-print">Visibility</span><select class="field-input compact-field-input" data-field="intel-carrier-filter-visibility" data-live-render="true" id="intelCarrierFilterVisibility">' +
      '<option value="all"' + ((filters.visibility || 'all') === 'all' ? ' selected' : '') + '>All</option>' +
      '<option value="visible"' + (filters.visibility === 'visible' ? ' selected' : '') + '>Visible now</option>' +
      '<option value="hidden"' + (filters.visibility === 'hidden' ? ' selected' : '') + '>Last seen only</option>' +
    '</select></label>' +
  '</div>';
}

function matchesIntelText(value, filterValue) {
  const query = String(filterValue || '').trim().toLowerCase();
  if (!query) {
    return true;
  }
  return String(value || '').toLowerCase().includes(query);
}

function matchesIntelStarFilters(entry, filters) {
  if (!matchesIntelText(entry.name, filters.name)) {
    return false;
  }
  if ((filters.owner || 'all') !== 'all') {
    if (filters.owner === 'unclaimed' && entry.ownerId !== null) {
      return false;
    }
    if (filters.owner !== 'unclaimed' && String(entry.ownerId) !== String(filters.owner)) {
      return false;
    }
  }
  const infraMin = String(filters.infraMin || '').trim();
  if (infraMin && (entry.economy + entry.industry + entry.science) < sanitizeWholeNumber(infraMin)) {
    return false;
  }
  const resourcesMin = String(filters.resourcesMin || '').trim();
  if (resourcesMin && entry.naturalResources < sanitizeWholeNumber(resourcesMin)) {
    return false;
  }
  if ((filters.visibility || 'all') === 'visible' && !entry.visible) {
    return false;
  }
  if ((filters.visibility || 'all') === 'hidden' && entry.visible) {
    return false;
  }
  return true;
}

function matchesIntelCarrierFilters(entry, filters) {
  if (!matchesIntelText(entry.name, filters.name)) {
    return false;
  }
  if ((filters.owner || 'all') !== 'all' && String(entry.ownerId) !== String(filters.owner)) {
    return false;
  }
  if ((filters.status || 'all') === 'docked' && entry.transit) {
    return false;
  }
  if ((filters.status || 'all') === 'transit' && !entry.transit) {
    return false;
  }
  const shipsMin = String(filters.shipsMin || '').trim();
  if (shipsMin && entry.ships < sanitizeWholeNumber(shipsMin)) {
    return false;
  }
  if ((filters.visibility || 'all') === 'visible' && !entry.visible) {
    return false;
  }
  if ((filters.visibility || 'all') === 'hidden' && entry.visible) {
    return false;
  }
  return true;
}

function renderIntelLedgerRow(player) {
  const profile = buildEmpireIntelProfile(player);
  if (profile.exact) {
    return '<div class="table-like compact-table-like">' +
      '<div class="table-cell"><strong>' + escapeHtml(player.name) + '</strong><div class="small-print">Command view</div></div>' +
      '<div class="table-cell">Stars<br><strong>' + profile.stats.stars + '</strong></div>' +
      '<div class="table-cell">Ships<br><strong>' + profile.stats.ships + '</strong></div>' +
      '<div class="table-cell">Carriers<br><strong>' + profile.stats.carriers + '</strong></div>' +
      '<div class="table-cell">Intel<br><strong>Exact</strong></div>' +
      '<div class="table-cell">Research<br><strong>' + escapeHtml(player.researchFocus ? titleCase(player.researchFocus) : 'Hidden') + '</strong></div>' +
    '</div>';
  }
  if (!profile.known) {
    return '<div class="table-like compact-table-like">' +
      '<div class="table-cell"><strong>' + escapeHtml(player.name) + '</strong><div class="small-print">No confirmed intel yet.</div></div>' +
      '<div class="table-cell">Stars<br><strong>?</strong></div>' +
      '<div class="table-cell">Ships<br><strong>?</strong></div>' +
      '<div class="table-cell">Carriers<br><strong>?</strong></div>' +
      '<div class="table-cell">Intel<br><strong>Unknown</strong></div>' +
      '<div class="table-cell">Research<br><strong>Unclear</strong></div>' +
    '</div>';
  }
  return '<div class="table-like compact-table-like">' +
    '<div class="table-cell"><strong>' + escapeHtml(player.name) + '</strong><div class="small-print">' + escapeHtml(describeIntelRecency(profile.contact.lastSeenHour, false)) + '</div></div>' +
    '<div class="table-cell">Stars<br><strong>' + profile.knownStars.length + '</strong></div>' +
    '<div class="table-cell">Ships<br><strong>' + profile.knownShips + '</strong></div>' +
    '<div class="table-cell">Carriers<br><strong>' + profile.knownCarriers.length + '</strong></div>' +
    '<div class="table-cell">Intel<br><strong>' + escapeHtml(profile.contact.focused ? 'Focused' : 'Observed') + '</strong></div>' +
    '<div class="table-cell">Research<br><strong>' + escapeHtml(profile.contact.researchFocusEstimate ? titleCase(profile.contact.researchFocusEstimate.techId) : 'Unclear') + '</strong></div>' +
  '</div>';
}

function describeIntelRecency(lastSeenHour, visible) {
  const seenHour = Number(lastSeenHour) || 0;
  const hoursAgo = Math.max(0, (Number(app.state.clockHours) || 0) - seenHour);
  if (visible) {
    return hoursAgo <= 0 ? 'Visible now' : 'Visible - refreshed ' + hoursAgo + 'h ago';
  }
  if (hoursAgo <= 0) {
    return 'Seen this tick';
  }
  if (hoursAgo < 24) {
    return 'Seen ' + hoursAgo + 'h ago';
  }
  return 'Seen ' + hoursAgo + 'h ago - ' + formatClock(seenHour);
}

function describeIntelCarrierLocation(entry) {
  if (entry.transit) {
    const fromStar = entry.transit.fromStarId !== null ? getStar(app.state, entry.transit.fromStarId) : null;
    const toStar = entry.transit.toStarId !== null ? getStar(app.state, entry.transit.toStarId) : null;
    return (fromStar ? fromStar.name : 'Unknown origin') + ' -> ' + (toStar ? toStar.name : 'Unknown destination');
  }
  if (entry.dockedStarId !== null) {
    const dockedStar = getStar(app.state, entry.dockedStarId);
    return 'Docked at ' + (dockedStar ? dockedStar.name : 'Unknown star');
  }
  return 'Position uncertain';
}

function describeIntelConfidence(confidence) {
  if (confidence === 'confirmed') {
    return 'Confirmed';
  }
  if (confidence === 'probable') {
    return 'Probable';
  }
  return 'Rumor';
}

function renderIntelFocusButton(intel, entry) {
  const readyInHours = intel && intel.focusReadyInHours ? intel.focusReadyInHours : 0;
  const ready = readyInHours <= 0;
  if (entry.focused) {
    return '<button class="micro-btn active" data-action="clear-intel-focus"' + (ready ? '' : ' disabled') + '>' + escapeHtml(ready ? 'Clear Focus' : 'Focused') + '</button>';
  }
  const label = ready ? 'Set Focus' : ('Cooldown ' + readyInHours + 'h');
  return '<button class="micro-btn" data-action="set-intel-focus" data-id="' + entry.playerId + '"' + (ready ? '' : ' disabled') + '>' + escapeHtml(label) + '</button>';
}

function formatTechEstimatePill(tech, estimate) {
  if (!estimate) {
    return '';
  }
  const range = estimate.low === estimate.high ? String(estimate.low) : (estimate.low + '-' + estimate.high);
  return '<span class="pill-tag">' + escapeHtml(tech.name.slice(0, 3) + ' ' + range) + '</span>';
}

function describeResearchFocusEstimate(estimate) {
  if (!estimate || !estimate.techId) {
    return 'Research clue: unclear';
  }
  return 'Research clue: ' + titleCase(estimate.techId) + ' focus (' + describeIntelConfidence(estimate.confidence) + ')';
}

function renderIntelContactRow(entry) {
  const player = entry.playerId !== null ? getPlayer(app.state, entry.playerId) : null;
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const relationKey = human && entry.playerId !== null ? human.relations[entry.playerId] : null;
  const relation = relationKey ? RELATIONS[relationKey] : null;
  return '<div class="table-like compact-table-like">' +
    '<div class="table-cell"><strong>' + escapeHtml(player ? player.name : entry.name) + '</strong><div class="small-print">' + escapeHtml(titleCase(entry.source || 'scan') + ' - ' + describeIntelRecency(entry.lastSeenHour, false)) + '</div></div>' +
    '<div class="table-cell">Relation<br><strong>' + escapeHtml(relation ? relation.name : 'Unknown') + '</strong></div>' +
    '<div class="table-cell">Known Stars<br><strong>' + knownIntelStarsForPlayer(entry.playerId).length + '</strong></div>' +
    '<div class="table-cell">Known Ships<br><strong>' + (knownIntelStarsForPlayer(entry.playerId).reduce((total, star) => total + star.ships, 0) + knownIntelCarriersForPlayer(entry.playerId).reduce((total, carrier) => total + carrier.ships, 0)) + '</strong></div>' +
    '<div class="table-cell">Focus<br>' + renderIntelFocusButton(getIntelState(), entry) + '</div>' +
  '</div>';
}

function renderIntelEstimateRow(entry) {
  const intel = getIntelState();
  const player = entry.playerId !== null ? getPlayer(app.state, entry.playerId) : null;
  const headline = entry.focused ? 'Focused signal' : 'Background read';
  const confidence = entry.focused ? 'Probable' : 'Rumor';
  return '<div class="selection-card nested-card">' +
    '<div class="diplomacy-header-row"><div><strong>' + escapeHtml(player ? player.name : entry.name) + '</strong><div class="selection-meta">' + escapeHtml(headline + ' - ' + confidence + ' - ' + describeIntelRecency(entry.lastSeenHour, false)) + '</div></div><div class="diplomacy-actions compact-diplomacy-actions">' + renderIntelFocusButton(intel, entry) + '</div></div>' +
    '<div class="tech-pill-row">' + renderEstimatedTechPills(entry) + '</div>' +
    '<div class="selection-meta">' + escapeHtml(describeResearchFocusEstimate(entry.researchFocusEstimate)) + '</div>' +
  '</div>';
}

function renderIntelStarRow(entry) {
  const intel = getIntelState();
  const owner = entry.ownerId !== null ? getPlayer(app.state, entry.ownerId) : null;
  const invader = entry.invaderOwnerId !== null ? getPlayer(app.state, entry.invaderOwnerId) : null;
  const metaBits = [owner ? owner.name : 'Unclaimed', describeIntelRecency(entry.lastSeenHour, entry.visible)];
  const terrain = describeStarTerrain(entry);
  const reconReady = (intel.reconReadyInHours || 0) <= 0;
  const reconLabel = !entry.visible ? 'Need Vision' : reconReady ? 'Recon Sweep' : 'Cooldown ' + intel.reconReadyInHours + 'h';
  if (terrain) {
    metaBits.push(terrain);
  }
  if (invader) {
    metaBits.push('Contested by ' + invader.name);
  }
  return '<div class="table-like compact-table-like">' +
    '<div class="table-cell"><strong>' + escapeHtml(entry.name) + '</strong><div class="small-print">' + escapeHtml(metaBits.join(' - ')) + '</div></div>' +
    '<div class="table-cell">Ships<br><strong>' + entry.ships + '</strong></div>' +
    '<div class="table-cell">Infra<br><strong>E' + entry.economy + ' I' + entry.industry + ' S' + entry.science + '</strong></div>' +
    '<div class="table-cell">Nat<br><strong>' + entry.naturalResources + '</strong></div>' +
    '<div class="table-cell">Gate<br><strong>' + (entry.gate ? 'Yes' : 'No') + '</strong></div>' +
    '<div class="table-cell">Ops<br><button class="micro-btn" data-action="run-intel-recon" data-id="' + entry.starId + '"' + (entry.visible && reconReady ? '' : ' disabled') + '>' + escapeHtml(reconLabel) + '</button></div>' +
  '</div>';
}

function renderIntelCarrierRow(entry) {
  const owner = entry.ownerId !== null ? getPlayer(app.state, entry.ownerId) : null;
  const metaBits = [owner ? owner.name : 'Unknown owner', describeIntelCarrierLocation(entry), describeIntelRecency(entry.lastSeenHour, entry.visible)];
  return '<div class="table-like compact-table-like">' +
    '<div class="table-cell"><strong>' + escapeHtml(entry.name) + '</strong><div class="small-print">' + escapeHtml(metaBits.join(' - ')) + '</div></div>' +
    '<div class="table-cell">Ships<br><strong>' + entry.ships + '</strong></div>' +
    '<div class="table-cell">Status<br><strong>' + (entry.transit ? 'Transit' : 'Docked') + '</strong></div>' +
    '<div class="table-cell">ETA<br><strong>' + (entry.transit ? (entry.transit.hoursRemaining + 'h') : 'Ready') + '</strong></div>' +
  '</div>';
}

function describeIntelFocusStatus(intel) {
  const hours = intel && intel.focusReadyInHours ? intel.focusReadyInHours : 0;
  return hours > 0 ? ('Retask in ' + hours + 'h') : 'Ready';
}

function describeIntelReconStatus(intel) {
  const hours = intel && intel.reconReadyInHours ? intel.reconReadyInHours : 0;
  return hours > 0 ? (hours + 'h cooldown') : 'Ready';
}

function renderIntelReconReportRow(entry) {
  const owner = entry.dominantOwnerId !== null ? getPlayer(app.state, entry.dominantOwnerId) : null;
  const headerBits = [describeIntelRecency(entry.hour, false), entry.confidence];
  if (owner) {
    headerBits.push(owner.name + ' dominant');
  }
  return '<div class="selection-card nested-card">' +
    '<div class="diplomacy-header-row"><div><strong>' + escapeHtml(entry.targetStarName) + '</strong><div class="selection-meta">' + escapeHtml(headerBits.join(' - ')) + '</div></div><div class="pill-tag">Recon</div></div>' +
    '<div class="selection-meta">' + escapeHtml(entry.fleetLabel) + '</div>' +
    '<div class="selection-meta">' + escapeHtml(entry.industryLabel) + '</div>' +
    '<div class="selection-meta">' + escapeHtml(entry.trafficLabel) + '</div>' +
    '<div class="selection-meta">' + escapeHtml(entry.weaponsLabel) + '</div>' +
  '</div>';
}

function renderIntelLaunchAlertRow(entry) {
  const owner = entry.ownerId !== null ? getPlayer(app.state, entry.ownerId) : null;
  const metaBits = [entry.sourceLabel, entry.directionLabel, entry.confidence];
  return '<div class="table-like compact-table-like">' +
    '<div class="table-cell"><strong>' + escapeHtml(owner ? owner.name : 'Unknown empire') + '</strong><div class="small-print">' + escapeHtml(metaBits.join(' - ')) + '</div></div>' +
    '<div class="table-cell">Launch<br><strong>' + escapeHtml(entry.sizeLabel) + '</strong></div>' +
    '<div class="table-cell">Seen<br><strong>' + escapeHtml(formatClock(entry.hour)) + '</strong></div>' +
  '</div>';
}

function renderLogTab() {
  app.dom.tabContent.innerHTML = '<div class="selection-card compact-card"><strong class="selection-title">Command Log</strong>' + app.state.messages.slice(0, 18).map((entry) => {
    return '<div class="log-entry compact-log-entry"><div class="log-time">' + escapeHtml(formatClock(entry.hour)) + '</div><div>' + escapeHtml(entry.text) + '</div></div>';
  }).join("") + '</div>';
}

function renderCompactSection(title, count, content) {
  return '<div class="compact-section"><div class="compact-section-header"><strong>' + escapeHtml(title) + '</strong><span class="pill-tag">' + count + '</span></div><div class="compact-list">' + content + '</div></div>';
}

function renderMiniList(title, content) {
  return '<div class="mini-list compact-list-wrap"><span class="small-print">' + escapeHtml(title) + '</span>' + content + '</div>';
}

function renderWaypointOrderOptions(selectedType) {
  return WAYPOINT_ORDER_OPTIONS.map((option) => {
    return '<option value="' + option.value + '"' + (selectedType === option.value ? ' selected' : '') + '>' + option.label + '</option>';
  }).join("");
}

function describeResearchPlan(player) {
  if (!player.researchFocus) {
    return 'Research hidden';
  }
  let description = titleCase(player.researchFocus) + ' focus';
  if (player.queuedResearchFocus) {
    description += ' -> ' + titleCase(player.queuedResearchFocus) + ' queued';
  }
  return description;
}

function describeResearchStatus(player) {
  if (!player.researchFocus) {
    return 'Research hidden';
  }
  return titleCase(player.researchFocus) +
    ' ' +
    formatResearchProgress(player.researchProgress) +
    ' / ' +
    researchCostForTech(app.state, player.researchFocus, player.tech[player.researchFocus]) +
    (player.queuedResearchFocus ? ' -> ' + titleCase(player.queuedResearchFocus) : '');
}

function metricCard(label, value) {
  return '<div class="summary-card"><span class="mini-label">' + escapeHtml(label) + '</span><strong>' + escapeHtml(String(value)) + '</strong></div>';
}

function metricBlock(label, value) {
  return '<div class="metric"><span class="metric-label">' + escapeHtml(label) + '</span><strong class="metric-value">' + escapeHtml(String(value)) + '</strong></div>';
}

function intelCard(label, value) {
  return '<div class="intel-card"><span class="mini-label">' + escapeHtml(label) + '</span><strong>' + escapeHtml(String(value)) + '</strong></div>';
}

function statsLine(label, tickValue, cycleValue) {
  return '<div class="stats-line"><span class="small-print">' + escapeHtml(label) + '</span><strong>' + escapeHtml(tickValue) + '</strong><span class="selection-meta">' + escapeHtml(cycleValue) + '</span></div>';
}

function actionButton(action, label, data, enabled) {
  const attrs = Object.keys(data || {}).map((key) => {
    return 'data-' + key + '="' + escapeHtml(String(data[key])) + '"';
  }).join(' ');
  return '<button class="action-btn' + (enabled ? ' primary' : '') + '" data-action="' + action + '" ' + attrs + (enabled ? '' : ' disabled') + '>' + escapeHtml(label) + '</button>';
}
