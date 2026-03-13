import { app } from "../core/app-context.js";
import { HUMAN_PLAYER_ID } from "../core/config.js";
import { showToast } from "../core/feedback.js";
import {
  carrierWorldPosition,
  createNewGame,
  ensureSelectionIsValid,
  getCarrier,
  getPlayer,
  getRouteOrderDraft,
  getStar,
  getWaypointOrder,
  normalizeGameState,
  normalizeWaypointOrder,
  saveGame,
  waypointOrderUsesAmount
} from "../game/model.js";
import {
  batchUpgradeSelectedStar,
  buildCarrier,
  buildGate,
  clearCarrierRoute,
  giftCredits,
  humanSetRelation,
  launchCarrierIfPossible,
  queueWaypoint,
  removeWaypoint,
  setTransferTarget,
  shareTech,
  transferAllShips,
  transferShips,
  upgradeSelectedStar
} from "../game/actions.js";
import {
  clearResearchQueue,
  queueResearchFocus,
  setResearchFocus
} from "../game/systems.js";
import {
  cameraState,
  centerCurrentSelection,
  centerOnWorld
} from "../render/scene.js";
import { clamp, distance2d, sanitizeWholeNumber } from "../core/utils.js";

export function bindUi() {
  window.addEventListener("resize", onResize);
  document.body.addEventListener("click", handleActionClick);
  document.body.addEventListener("input", handleFieldInput);
  document.body.addEventListener("change", handleFieldInput);
  app.dom.canvas.addEventListener("pointerdown", onPointerDown);
  app.dom.canvas.addEventListener("pointermove", onPointerMove);
  app.dom.canvas.addEventListener("pointerup", onPointerUp);
  app.dom.canvas.addEventListener("pointercancel", onPointerUp);
  app.dom.canvas.addEventListener("wheel", onWheel, { passive: false });
}

function onResize() {
  if (typeof app.onResize === "function") {
    app.onResize();
  }
}

function handleFieldInput(event) {
  const field = event.target.dataset.field;
  if (!field) {
    return;
  }

  if (field === "waypoint-order-type" || field === "waypoint-order-amount") {
    const carrierId = Number(event.target.dataset.id);
    const draft = getRouteOrderDraft(carrierId);
    if (field === "waypoint-order-type") {
      draft.type = event.target.value;
      syncWaypointAmountFieldDisabled("draft", carrierId, null, draft.type);
    } else {
      draft.amount = sanitizeWholeNumber(event.target.value);
    }
    app.ui.dirty = true;
    return;
  }

  if (field === "batch-upgrade-budget") {
    app.ui.batchUpgradeBudgets[Number(event.target.dataset.id)] = event.target.value;
    return;
  }

  if (field === "route-waypoint-type" || field === "route-waypoint-amount") {
    const carrier = getCarrier(app.state, Number(event.target.dataset.id));
    const waypointIndex = Number(event.target.dataset.index);
    if (!carrier || !carrier.route[waypointIndex]) {
      return;
    }
    const order = getWaypointOrder(carrier.route[waypointIndex]);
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

function togglePanelCollapse(panel) {
  if (panel === "left") {
    app.ui.layout.leftCollapsed = !app.ui.layout.leftCollapsed;
    return;
  }
  if (panel === "right") {
    app.ui.layout.rightCollapsed = !app.ui.layout.rightCollapsed;
    return;
  }
  if (panel === "bottom") {
    app.ui.layout.bottomCollapsed = !app.ui.layout.bottomCollapsed;
  }
}

function toggleBottomExpand() {
  if (app.ui.layout.bottomCollapsed) {
    app.ui.layout.bottomCollapsed = false;
    app.ui.layout.bottomExpanded = true;
    return;
  }
  app.ui.layout.bottomExpanded = !app.ui.layout.bottomExpanded;
}

function handleActionClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) {
    return;
  }
  const action = button.dataset.action;
  app.ui.forceSelectionRender = true;

  if (action === "toggle-pause") {
    app.state.paused = !app.state.paused;
  } else if (action === "set-speed") {
    app.state.speed = Number(button.dataset.speed);
    app.state.paused = false;
  } else if (action === "advance-24") {
    for (let index = 0; index < 24; index += 1) {
      app.advanceGameHour();
    }
  } else if (action === "save-game") {
    showToast(saveGame(app.state, true) === "saved" ? "Campaign saved to local storage." : "Save failed.");
  } else if (action === "new-game") {
    if (window.confirm("Start a new campaign? The current autosave will be replaced.")) {
      app.state = normalizeGameState(createNewGame(Date.now()));
      app.ui.routeModeCarrierId = null;
      app.ui.routeOrderDrafts = {};
      app.ui.batchUpgradeBudgets = {};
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
  } else if (action === "toggle-panel-collapse") {
    togglePanelCollapse(button.dataset.panel);
  } else if (action === "toggle-bottom-expand") {
    toggleBottomExpand();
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
    upgradeSelectedStar(app.state, Number(button.dataset.id), button.dataset.field);
  } else if (action === "batch-upgrade-star") {
    const starId = Number(button.dataset.id);
    const budgetField = document.getElementById("batchUpgradeBudget-" + starId);
    const budget = sanitizeWholeNumber(budgetField ? budgetField.value : app.ui.batchUpgradeBudgets[starId]);
    app.ui.batchUpgradeBudgets[starId] = String(budget);
    batchUpgradeSelectedStar(app.state, starId, button.dataset.field, budget);
  } else if (action === "build-gate") {
    buildGate(app.state, Number(button.dataset.id));
  } else if (action === "build-carrier") {
    buildCarrier(app.state, Number(button.dataset.id));
  } else if (action === "transfer-ships") {
    transferShips(app.state, Number(button.dataset.id), Number(button.dataset.amount));
  } else if (action === "set-transfer-target") {
    setTransferTarget(app.state, Number(button.dataset.id), button.dataset.target);
  } else if (action === "transfer-all") {
    transferAllShips(app.state, Number(button.dataset.id), button.dataset.target);
  } else if (action === "toggle-route") {
    const carrierId = Number(button.dataset.id);
    getRouteOrderDraft(carrierId);
    app.ui.routeModeCarrierId = app.ui.routeModeCarrierId === carrierId ? null : carrierId;
    app.state.selection = { type: "carrier", id: carrierId };
  } else if (action === "launch-carrier") {
    launchCarrierIfPossible(app.state, getCarrier(app.state, Number(button.dataset.id)));
  } else if (action === "clear-route") {
    clearCarrierRoute(app.state, Number(button.dataset.id));
  } else if (action === "remove-waypoint") {
    removeWaypoint(app.state, Number(button.dataset.id), Number(button.dataset.index));
  } else if (action === "set-research") {
    setResearchFocus(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
  } else if (action === "queue-research") {
    queueResearchFocus(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
  } else if (action === "clear-research-queue") {
    clearResearchQueue(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
  } else if (action === "set-relation") {
    humanSetRelation(app.state, Number(button.dataset.id), button.dataset.relation);
  } else if (action === "send-credits") {
    giftCredits(app.state, Number(button.dataset.id));
  } else if (action === "share-tech") {
    shareTech(app.state, Number(button.dataset.id));
  }

  ensureSelectionIsValid(app.state);
  app.ui.dirty = true;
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
  const previous = app.ui.pointers[event.pointerId];
  app.ui.pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
  const pointers = pointerArray();

  if (pointers.length === 1) {
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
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
    const first = pointers[0];
    const second = pointers[1];
    const currentDistance = distance2d(first.x, first.y, second.x, second.y);
    const currentCenter = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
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
  const pointers = pointerArray();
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
  return Object.keys(app.ui.pointers).map((id) => app.ui.pointers[id]);
}

function onWheel(event) {
  event.preventDefault();
  app.ui.camera.distance = clamp(app.ui.camera.distance + event.deltaY * 0.75, 280, 1800);
}

function panCamera(dx, dy) {
  const camera = cameraState();
  const worldPerPixel = app.ui.camera.distance / camera.focal;
  app.ui.camera.target.x += (-camera.right.x * dx + camera.up.x * dy) * worldPerPixel;
  app.ui.camera.target.y += (-camera.right.y * dx + camera.up.y * dy) * worldPerPixel;
  app.ui.camera.target.z += (-camera.right.z * dx + camera.up.z * dy) * worldPerPixel;
}

function handleMapTap(x, y) {
  const target = hitTest(x, y);
  if (!target) {
    return;
  }
  if (app.ui.routeModeCarrierId !== null && target.type === "star") {
    queueWaypoint(app.state, app.ui.routeModeCarrierId, target.id);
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

function hitTest(x, y) {
  let best = null;
  let bestScore = Infinity;
  app.ui.hitTargets.forEach((target) => {
    const dx = target.x - x;
    const dy = target.y - y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance <= target.radius) {
      const score = distance + target.depth * 0.001;
      if (score < bestScore) {
        bestScore = score;
        best = target;
      }
    }
  });
  return best;
}

function syncWaypointAmountFieldDisabled(scope, carrierId, index, orderType) {
  const suffix = scope === "route" ? carrierId + "-" + index : String(carrierId);
  const fieldId = scope === "route" ? "routeWaypointAmount-" + suffix : "waypointOrderAmount-" + suffix;
  const amountField = document.getElementById(fieldId);
  if (!amountField) {
    return;
  }
  amountField.disabled = !waypointOrderUsesAmount(orderType);
}