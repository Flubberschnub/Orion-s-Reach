import { app } from "../core/app-context.js";
import {
  HUMAN_PLAYER_ID,
  PRODUCTION_CYCLE_HOURS,
  RELATIONS,
  TECHS,
  WAYPOINT_ORDER_OPTIONS
} from "../core/config.js";
import {
  canUpgradeStar,
  carrierCost,
  carriersForOwner,
  computePlayerStats,
  computePower,
  describeCarrierLocation,
  describeWaypointOrder,
  dockedCarriersAtStar,
  effectiveNaturalResources,
  gateCost,
  getCarrier,
  getPlayer,
  getRouteOrderDraft,
  getStar,
  getWaypointOrder,
  getWaypointStarId,
  hyperspaceRange,
  naturalResourcesValue,
  ownedStarsFor,
  researchCost,
  scanningRange,
  totalDefendingShipsAtStar,
  upgradeCost,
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
  titleCase
} from "../core/utils.js";

export function renderHud() {
  const focusSnapshot = captureFocusedField();
  const state = app.state;
  const human = getPlayer(state, HUMAN_PLAYER_ID);
  const freezePanels = !app.ui.forceSelectionRender && shouldFreezePanelRenders(focusSnapshot);

  app.dom.clockLabel.textContent = formatClock(state.clockHours);
  app.dom.creditsLabel.textContent = String(human.credits);
  app.dom.researchLabel.textContent = describeResearchStatus(human);
  app.dom.pauseBtn.textContent = state.paused ? "Resume" : "Pause";

  renderChromeLayout();
  updateSpeedButtons();
  if (!freezePanels) {
    renderEmpireSummary();
    renderOwnedLists();
    renderSelection();
    renderTabs();
  }

  app.dom.waypointBanner.classList.toggle("hidden", app.ui.routeModeCarrierId === null);
  app.dom.helpOverlay.classList.toggle("hidden", !app.ui.overlayHelpOpen);
  app.dom.helpOverlay.setAttribute("aria-hidden", app.ui.overlayHelpOpen ? "false" : "true");
  renderStatsOverlay();
  app.ui.forceSelectionRender = false;
  restoreFocusedField(focusSnapshot);
}

function renderChromeLayout() {
  const layout = app.ui.layout;
  const bottomState = layout.bottomCollapsed ? "collapsed" : layout.bottomExpanded ? "expanded" : "open";

  app.dom.appShell.dataset.leftPanel = layout.leftCollapsed ? "collapsed" : "open";
  app.dom.appShell.dataset.rightPanel = layout.rightCollapsed ? "collapsed" : "open";
  app.dom.appShell.dataset.bottomPanel = bottomState;

  app.dom.leftPanel.setAttribute("aria-expanded", layout.leftCollapsed ? "false" : "true");
  app.dom.rightPanel.setAttribute("aria-expanded", layout.rightCollapsed ? "false" : "true");
  app.dom.bottomPanel.setAttribute("aria-expanded", layout.bottomCollapsed ? "false" : "true");

  app.dom.leftPanelToggleBtn.textContent = layout.leftCollapsed ? "Open" : "Collapse";
  app.dom.rightPanelToggleBtn.textContent = layout.rightCollapsed ? "Open" : "Collapse";
  app.dom.bottomPanelToggleBtn.textContent = layout.bottomCollapsed ? "Open" : "Collapse";
  app.dom.bottomPanelExpandBtn.textContent = layout.bottomExpanded ? "Compact" : "Expand";
  app.dom.bottomPanelExpandBtn.disabled = layout.bottomCollapsed;
}

function updateSpeedButtons() {
  const buttons = document.querySelectorAll(".speed-btn");
  for (let index = 0; index < buttons.length; index += 1) {
    buttons[index].classList.toggle("active", Number(buttons[index].dataset.speed) === app.state.speed);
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
    withinSelection: app.dom.selectionContent.contains(active),
    selectionKey: selectionStateKey(app.state.selection),
    withinTab: app.dom.tabContent.contains(active),
    activeTab: app.ui.activeTab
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

function shouldFreezePanelRenders(snapshot) {
  return shouldFreezeSelectionRender(snapshot) || shouldFreezeTabRender(snapshot);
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
  if (snapshot.activeTab !== app.ui.activeTab) {
    return false;
  }
  return !!document.getElementById(snapshot.id);
}

function renderEmpireSummary() {
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const stats = human.stats;
  app.dom.empireSummary.innerHTML = [
    metricCard("Stars", stats.stars),
    metricCard("Ships", stats.ships),
    metricCard("Carriers", stats.carriers),
    metricCard("Power", computePower(app.state, HUMAN_PLAYER_ID)),
    metricCard("Income", stats.economy + " econ"),
    metricCard("Industry", stats.industry),
    metricCard("Science", stats.science),
    metricCard("Ships/tick", formatRate(shipsProducedPerTick(human, stats)))
  ].join("");
}

function renderOwnedLists() {
  const stars = ownedStarsFor(app.state, HUMAN_PLAYER_ID).slice().sort((first, second) => first.name.localeCompare(second.name));
  const carriers = carriersForOwner(app.state, HUMAN_PLAYER_ID).slice().sort((first, second) => first.name.localeCompare(second.name));

  app.dom.ownedStarCount.textContent = String(stars.length);
  app.dom.carrierCount.textContent = String(carriers.length);

  app.dom.ownedStarsList.innerHTML = stars.map((star) => {
    const localStrength = totalDefendingShipsAtStar(app.state, star);
    return '<button class="list-btn" data-action="select-star" data-id="' + star.id + '">' +
      "<strong>" + escapeHtml(star.name) + '</strong>' +
      '<span class="meta">' + localStrength + " strength - E" + star.economy + " I" + star.industry + " S" + star.science + "</span>" +
      "</button>";
  }).join("");

  app.dom.carrierList.innerHTML = carriers.map((carrier) => {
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
  const owner = star.ownerId !== null ? getPlayer(app.state, star.ownerId) : null;
  const canManage = star.ownerId === HUMAN_PLAYER_ID;
  const dockedCarriers = dockedCarriersAtStar(app.state, star.id);
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const resourcePlayer = owner || human;
  const actions = canManage
    ? [
      actionButton("upgrade-star", "Economy +" + upgradeCost(star, "economy", human), { id: star.id, field: "economy" }, canUpgradeStar(human, star, "economy")),
      actionButton("upgrade-star", "Industry +" + upgradeCost(star, "industry", human), { id: star.id, field: "industry" }, canUpgradeStar(human, star, "industry")),
      actionButton("upgrade-star", "Science +" + upgradeCost(star, "science", human), { id: star.id, field: "science" }, canUpgradeStar(human, star, "science")),
      actionButton("build-gate", star.gate ? "Gate Online" : "Warp Gate " + gateCost(human), { id: star.id }, !star.gate),
      actionButton("build-carrier", "New Carrier " + carrierCost(), { id: star.id }, true)
    ].join("")
    : "";

  return [
    '<div class="selection-card">',
    '<div class="selection-title">' + escapeHtml(star.name) + '</div>',
    '<div class="selection-meta">' + (owner ? escapeHtml(owner.name) : "Unclaimed") + (star.gate ? " - Warp gate" : " - No gate") + '</div>',
    '<div class="metrics-grid">',
    metricBlock("Ships", totalDefendingShipsAtStar(app.state, star)),
    metricBlock("Owner", owner ? owner.name.split(" ")[0] : "Neutral"),
    metricBlock("Natural State", naturalResourcesValue(star)),
    metricBlock("Effective Resources", effectiveNaturalResources(star, resourcePlayer)),
    metricBlock("Economy", star.economy),
    metricBlock("Industry", star.industry),
    metricBlock("Science", star.science),
    metricBlock("Conflict", describeStarConflict(app.state, star)),
    '</div>',
    canManage ? '<div class="action-grid">' + actions + '</div>' : '',
    dockedCarriers.length ? '<div class="mini-list"><span class="small-print">Docked carriers</span>' + dockedCarriers.map((carrier) => {
      return '<button class="list-btn" data-action="select-carrier" data-id="' + carrier.id + '"><strong>' + escapeHtml(carrier.name) + '</strong><span class="meta">' + carrier.ships + ' ships</span></button>';
    }).join("") + '</div>' : '<div class="selection-meta">No carriers docked here.</div>',
    '</div>'
  ].join("");
}

function renderCarrierSelection(carrier) {
  if (!carrier) {
    return "";
  }

  const owner = getPlayer(app.state, carrier.ownerId);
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
    '<div class="selection-card">',
    '<div class="selection-title">' + escapeHtml(carrier.name) + '</div>',
    '<div class="selection-meta">' + escapeHtml(owner.name) + ' - ' + escapeHtml(describeCarrierLocation(app.state, carrier)) + '</div>',
    '<div class="metrics-grid">',
    metricBlock("Ships", carrier.ships),
    metricBlock("Status", carrier.transit ? "In transit" : "Docked"),
    metricBlock("ETA", carrier.transit ? carrier.transit.hoursRemaining + "h" : "Ready"),
    metricBlock("Route", routeEntries.length ? routeEntries.length + " hops" : "None"),
    '</div>',
    carrier.ownerId === HUMAN_PLAYER_ID ? '<div class="action-grid">' +
      actionButton("transfer-ships", "+5 Ships", { id: carrier.id, amount: 5 }, !!dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID) +
      actionButton("transfer-ships", "-5 Ships", { id: carrier.id, amount: -5 }, !!dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID && carrier.ships > 0) +
      actionButton("toggle-route", app.ui.routeModeCarrierId === carrier.id ? "Stop Queue" : "Queue Route", { id: carrier.id }, !carrier.transit) +
      actionButton("launch-carrier", "Launch", { id: carrier.id }, !carrier.transit && carrier.route.length > 0) +
      actionButton("clear-route", "Clear Route", { id: carrier.id }, carrier.route.length > 0 || carrier.transit) +
      '</div>' : '',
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
      '</div>',
      '</div>'
    ].join("") : '',
    carrier.ownerId === HUMAN_PLAYER_ID ? [
      '<div class="selection-card">',
      '<strong class="selection-title">New Waypoint Default</strong>',
      '<div class="selection-meta">While queue mode is active, each tapped star starts with this order. You can edit every queued waypoint below.</div>',
      '<div class="route-order-grid">',
      '<label class="field-stack"><span class="small-print">Action</span><select class="field-input" data-field="waypoint-order-type" data-id="' + carrier.id + '" id="waypointOrderType-' + carrier.id + '">' + renderWaypointOrderOptions(routeDraft.type) + '</select></label>',
      '<label class="field-stack"><span class="small-print">Amount</span><input class="field-input" data-field="waypoint-order-amount" data-id="' + carrier.id + '" id="waypointOrderAmount-' + carrier.id + '" type="number" min="0" step="1" value="' + routeDraft.amount + '"' + (waypointOrderUsesAmount(routeDraft.type) ? '' : ' disabled') + '></label>',
      '<div class="selection-meta route-note">Use the amount field for specific drop, collect, and garrison orders.</div>',
      '</div>',
      '</div>'
    ].join("") : '',
    routeEntries.length ? '<div class="route-list"><span class="small-print">Queued waypoints</span>' + routeEntries.map((entry, index) => {
      return [
        '<div class="selection-card route-waypoint-card">',
        '<div class="route-waypoint-header">',
        '<div><strong>' + (index + 1) + '. ' + escapeHtml(entry.name) + '</strong><span class="selection-meta">' + escapeHtml(describeWaypointOrder(entry.order)) + '</span></div>',
        carrier.ownerId === HUMAN_PLAYER_ID ? '<button class="micro-btn" data-action="remove-waypoint" data-id="' + carrier.id + '" data-index="' + index + '">Remove</button>' : '',
        '</div>',
        carrier.ownerId === HUMAN_PLAYER_ID ? [
          '<div class="route-order-grid">',
          '<label class="field-stack"><span class="small-print">Action</span><select class="field-input" data-field="route-waypoint-type" data-id="' + carrier.id + '" data-index="' + index + '" id="routeWaypointType-' + carrier.id + '-' + index + '">' + renderWaypointOrderOptions(entry.order.type) + '</select></label>',
          '<label class="field-stack"><span class="small-print">Amount</span><input class="field-input" data-field="route-waypoint-amount" data-id="' + carrier.id + '" data-index="' + index + '" id="routeWaypointAmount-' + carrier.id + '-' + index + '" type="number" min="0" step="1" value="' + entry.order.amount + '"' + (waypointOrderUsesAmount(entry.order.type) ? '' : ' disabled') + '></label>',
          '<div class="selection-meta route-note">Waypoint ' + (index + 1) + ' is set to ' + escapeHtml(describeWaypointOrder(entry.order)) + '.</div>',
          '</div>'
        ].join("") : '',
        '</div>'
      ].join("");
    }).join("") + '</div>' : '<div class="selection-meta">No queued waypoints.</div>',
    dockedStar && dockedStar.ownerId === HUMAN_PLAYER_ID ? '<div class="selection-meta">Docked at ' + escapeHtml(dockedStar.name) + '. Transfer ships, set a waypoint order, then queue the route.</div>' : '',
    '</div>'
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
  const alive = app.state.players.filter((player) => !player.defeated).length;
  return [
    '<div class="stats-overview-grid">',
    intelCard("Galactic Time", formatClock(app.state.clockHours)),
    intelCard("Next Cycle", app.state.productionCountdown + 'h'),
    intelCard("Empires Active", alive + ' / ' + app.state.players.length),
    '</div>',
    '<div class="stats-empire-grid">' + app.state.players.slice().sort((first, second) => {
      return computePower(app.state, second.id) - computePower(app.state, first.id);
    }).map((player) => renderEmpireStatsCard(player)).join("") + '</div>'
  ].join("");
}

function renderEmpireStatsCard(player) {
  const stats = player.stats || computePlayerStats(app.state, player.id);
  const creditsCycle = stats.economy * (6 + player.tech.banking * 2);
  const shipsCycle = shipsProducedPerCycle(player, stats);
  const researchCycle = researchProducedPerCycle(player, stats);
  const researchTick = researchProducedPerTick(player, stats);
  return [
    '<div class="selection-card empire-stats-card">',
    '<div class="empire-stats-header">',
    '<div class="empire-stats-title"><span class="empire-color-chip" style="background:' + escapeHtml(player.color) + '; box-shadow: 0 0 0 1px ' + escapeHtml(hexToRgba(player.color, 0.32)) + ';"></span><div><strong>' + escapeHtml(player.name) + '</strong><span class="selection-meta">' + (player.defeated ? 'Defeated' : 'Operational') + ' - ' + escapeHtml(describeResearchPlan(player)) + '</span></div></div>',
    '<span class="pill-tag">' + computePower(app.state, player.id) + ' pts</span>',
    '</div>',
    '<div class="metrics-grid">',
    metricBlock("Stars", stats.stars),
    metricBlock("Ships", stats.ships),
    metricBlock("Carriers", stats.carriers),
    metricBlock("Economy", stats.economy),
    metricBlock("Industry", stats.industry),
    metricBlock("Science", stats.science),
    '</div>',
    '<div class="stats-line-list">',
    statsLine("Credits", formatRate(creditsCycle / PRODUCTION_CYCLE_HOURS) + ' / tick', creditsCycle + ' / cycle'),
    statsLine("Ships", formatRate(shipsProducedPerTick(player, stats)) + ' / tick', formatRate(shipsCycle) + ' / cycle'),
    statsLine("Research", formatRate(researchTick) + ' / tick', formatRate(researchCycle) + ' / cycle'),
    statsLine("Research Progress", formatResearchProgress(player.researchProgress) + ' / ' + researchCost(player.tech[player.researchFocus]), 'Toward ' + titleCase(player.researchFocus)),
    '</div>',
    '<div class="tech-pill-row">' + TECHS.map((tech) => '<span class="pill-tag">' + tech.name.charAt(0) + String(player.tech[tech.id]) + '</span>').join("") + '</div>',
    '</div>'
  ].join("");
}

function renderTabs() {
  const buttons = app.dom.tabStrip.querySelectorAll(".tab-btn");
  for (let index = 0; index < buttons.length; index += 1) {
    buttons[index].classList.toggle("active", buttons[index].dataset.tab === app.ui.activeTab);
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
  const human = getPlayer(app.state, HUMAN_PLAYER_ID);
  const humanStats = human.stats;
  app.dom.tabContent.innerHTML = [
    '<div class="intel-grid">' +
      intelCard("Cycle", app.state.productionCountdown + 'h to credits') +
      intelCard("Ships", formatRate(shipsProducedPerTick(human, humanStats)) + ' / tick') +
      intelCard("Range", hyperspaceRange(human)) +
      intelCard("Scan", scanningRange(human)) +
      intelCard("Research", describeResearchPlan(human)) +
    '</div>',
    renderEmpireBatchUpgradePanel(human),
    '<div class="selection-card"><strong class="selection-title">Situation</strong><div class="selection-meta">You control ' + humanStats.stars + ' stars with ' + humanStats.ships + ' ships total. Ships now build continuously every hour, banking lands on the 24-hour cycle, and fast expansion still wins openings.</div></div>',
    '<div class="selection-card"><strong class="selection-title">Recent Orders</strong>' +
      app.state.messages.slice(0, 4).map((entry) => {
        return '<div class="log-entry"><div class="log-time">' + escapeHtml(formatClock(entry.hour)) + '</div><div>' + escapeHtml(entry.text) + '</div></div>';
      }).join("") +
    '</div>'
  ].join("");
}

function renderEmpireBatchUpgradePanel(human) {
  const budgetValue = escapeHtml(app.ui.empireBatchUpgradeBudget || "100");
  return [
    '<div class="selection-card">',
    '<strong class="selection-title">Empire Infrastructure</strong>',
    '<div class="selection-meta">Enter a credit budget, then buy the cheapest available points across all owned stars for the infrastructure type you choose.</div>',
    '<div class="route-order-grid">',
    '<label class="field-stack grid-span-full"><span class="small-print">Spend up to</span><input class="field-input" data-field="empire-batch-upgrade-budget" id="empireBatchUpgradeBudget" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="' + budgetValue + '"></label>',
    '<div class="selection-meta grid-span-full">Current cheapest: Economy ' + cheapestEmpireUpgradeCost(human, "economy") + ' | Industry ' + cheapestEmpireUpgradeCost(human, "industry") + ' | Science ' + cheapestEmpireUpgradeCost(human, "science") + '.</div>',
    '</div>',
    '<div class="action-grid">',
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
    const cost = upgradeCost(stars[index], field, human);
    if (cost < bestCost) {
      bestCost = cost;
    }
  }
  return isFinite(bestCost) ? String(bestCost) : 'n/a';
}

function renderTechTab() {
  const player = getPlayer(app.state, HUMAN_PLAYER_ID);
  const stats = player.stats || computePlayerStats(app.state, HUMAN_PLAYER_ID);
  const researchPerTick = researchProducedPerTick(player, stats);
  const researchPerCycle = researchProducedPerCycle(player, stats);
  app.dom.tabContent.innerHTML = [
    '<div class="selection-card"><strong class="selection-title">Research Control</strong><div class="selection-meta">Active: ' + escapeHtml(titleCase(player.researchFocus)) + ' - Next queued: ' + escapeHtml(player.queuedResearchFocus ? titleCase(player.queuedResearchFocus) : 'None') + '</div><div class="selection-meta">Rate: ' + escapeHtml(formatRate(researchPerTick)) + ' / tick - ' + escapeHtml(formatRate(researchPerCycle)) + ' / cycle</div></div>',
    TECHS.map((tech) => {
      const level = player.tech[tech.id];
      const focus = player.researchFocus === tech.id;
      const queued = player.queuedResearchFocus === tech.id;
      const cost = researchCost(level);
      const progress = focus ? Math.min(100, Math.round(player.researchProgress / cost * 100)) : 0;
      const status = focus ? 'Active research' : queued ? 'Queued next' : 'Next cost ' + cost;
      const queueAction = !focus
        ? (queued
          ? '<button class="action-btn" data-action="clear-research-queue" data-tech="' + tech.id + '">Clear Queue</button>'
          : '<button class="action-btn" data-action="queue-research" data-tech="' + tech.id + '">Queue Next</button>')
        : '';
      return '<div class="tech-row"><strong>' + escapeHtml(tech.name) + ' - L' + level + '</strong><div class="selection-meta">' + escapeHtml(tech.description) + '</div>' +
        (focus ? '<div class="progress-track"><div class="progress-fill" style="width:' + progress + '%"></div></div>' : '') +
        '<div class="tech-actions"><span class="pill-tag">' + status + '</span><button class="action-btn ' + (focus ? '' : 'primary') + '" data-action="set-research" data-tech="' + tech.id + '"' + (focus ? ' disabled' : '') + '>' + (focus ? 'Researching' : 'Focus Now') + '</button>' + queueAction + '</div></div>';
    }).join("")
  ].join("");
}

function renderDiplomacyTab() {
  const cards = [];
  for (let index = 0; index < app.state.players.length; index += 1) {
    if (index === HUMAN_PLAYER_ID) {
      continue;
    }
    const other = getPlayer(app.state, index);
    const relationKey = getPlayer(app.state, HUMAN_PLAYER_ID).relations[index];
    const relation = RELATIONS[relationKey];
    cards.push(
      '<div class="diplomacy-card"><strong>' + escapeHtml(other.name) + '</strong>' +
      '<div class="diplomacy-meta">Power ' + computePower(app.state, index) + ' - Trust ' + Math.round(getPlayer(app.state, HUMAN_PLAYER_ID).trust[index] * 100) + '%</div>' +
      '<div class="diplomacy-actions"><span class="relation-pill" style="border-color:' + relation.color + '; color:' + relation.color + '">' + relation.name + '</span>' +
      actionButton("set-relation", "War", { id: index, relation: "war" }, relationKey !== "war") +
      actionButton("set-relation", "Truce", { id: index, relation: "truce" }, relationKey !== "truce") +
      actionButton("set-relation", "Alliance", { id: index, relation: "alliance" }, relationKey !== "alliance") +
      actionButton("send-credits", "Gift 25", { id: index }, true) +
      actionButton("share-tech", "Share Tech", { id: index }, relationKey === "alliance") +
      '</div></div>'
    );
  }
  app.dom.tabContent.innerHTML = cards.join("");
}

function renderIntelTab() {
  app.dom.tabContent.innerHTML = [
    '<div class="selection-card"><strong class="selection-title">Empire Ledger</strong><div class="selection-meta">This board tracks total stars, fleets, carriers, hourly ship output, and approximate military strength for every surviving empire.</div></div>',
    app.state.players.map((player) => {
      return '<div class="table-like">' +
        '<div class="table-cell"><strong>' + escapeHtml(player.name) + '</strong><div class="small-print">' + escapeHtml(titleCase(player.researchFocus)) + '</div></div>' +
        '<div class="table-cell">Stars<br><strong>' + player.stats.stars + '</strong></div>' +
        '<div class="table-cell">Ships<br><strong>' + player.stats.ships + '</strong></div>' +
        '<div class="table-cell">Carriers<br><strong>' + player.stats.carriers + '</strong></div>' +
        '<div class="table-cell">Ship/tick<br><strong>' + formatRate(shipsProducedPerTick(player, player.stats)) + '</strong></div>' +
        '<div class="table-cell">Power<br><strong>' + computePower(app.state, player.id) + '</strong></div>' +
      '</div>';
    }).join("")
  ].join("");
}

function renderLogTab() {
  app.dom.tabContent.innerHTML = app.state.messages.slice(0, 16).map((entry) => {
    return '<div class="log-entry"><div class="log-time">' + escapeHtml(formatClock(entry.hour)) + '</div><div>' + escapeHtml(entry.text) + '</div></div>';
  }).join("");
}

function renderWaypointOrderOptions(selectedType) {
  return WAYPOINT_ORDER_OPTIONS.map((option) => {
    return '<option value="' + option.value + '"' + (selectedType === option.value ? ' selected' : '') + '>' + option.label + '</option>';
  }).join("");
}

function describeResearchPlan(player) {
  let description = titleCase(player.researchFocus) + ' focus';
  if (player.queuedResearchFocus) {
    description += ' -> ' + titleCase(player.queuedResearchFocus) + ' queued';
  }
  return description;
}

function describeResearchStatus(player) {
  return titleCase(player.researchFocus) +
    ' ' +
    formatResearchProgress(player.researchProgress) +
    ' / ' +
    researchCost(player.tech[player.researchFocus]) +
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




