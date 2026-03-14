import { app } from '../core/app-context.js';
import { HUMAN_PLAYER_ID } from '../core/config.js';
import { showToast } from '../core/feedback.js';
import { isMultiplayerEnabled, sendMultiplayerCommand } from '../core/network.js';
import {
  carrierWorldPosition,
  createNewGame,
  ensureSelectionIsValid,
  getCarrier,
  getMailThread,
  getPlayer,
  getRouteOrderDraft,
  getScanSharingConfig,
  getStar,
  ownedStarsFor,
  getWaypointOrder,
  normalizeGameState,
  normalizeWaypointOrder,
  saveGame,
  waypointOrderUsesAmount
} from '../game/model.js';
import {
  batchUpgradeEmpire,
  buildCarrier,
  buildGate,
  clearCarrierRoute,
  createMailThread,
  giftCredits,
  humanSetRelation,
  postBulletin,
  queueCarrierLaunch,
  queueWaypoint,
  removeWaypoint,
  replyMailThread,
  requestAlliance,
  respondAllianceRequest,
  setTransferTarget,
  shareTech,
  transferAllShips,
  transferShips,
  updateScanSharing,
  upgradeSelectedStar
} from '../game/actions.js';
import {
  clearResearchQueue,
  queueResearchFocus,
  setResearchFocus
} from '../game/systems.js';
import {
  cameraState,
  centerCurrentSelection,
  centerOnWorld
} from '../render/scene.js';
import { clamp, distance2d, sanitizeWholeNumber } from '../core/utils.js';

export function bindUi() {
  window.addEventListener('resize', onResize);
  document.body.addEventListener('click', handleActionClick);
  document.body.addEventListener('input', handleFieldInput);
  document.body.addEventListener('change', handleFieldInput);
  app.dom.canvas.addEventListener('pointerdown', onPointerDown);
  app.dom.canvas.addEventListener('pointermove', onPointerMove);
  app.dom.canvas.addEventListener('pointerup', onPointerUp);
  app.dom.canvas.addEventListener('pointercancel', onPointerUp);
  app.dom.canvas.addEventListener('wheel', onWheel, { passive: false });
}

function onResize() {
  if (typeof app.onResize === 'function') {
    app.onResize();
  }
}

function handleFieldInput(event) {
  const field = event.target.dataset.field;
  if (!field) {
    return;
  }

  if (field === 'waypoint-order-type' || field === 'waypoint-order-amount') {
    const carrierId = Number(event.target.dataset.id);
    const draft = getRouteOrderDraft(carrierId);
    if (field === 'waypoint-order-type') {
      draft.type = event.target.value;
      syncWaypointAmountFieldDisabled('draft', carrierId, null, draft.type);
    } else {
      draft.amount = sanitizeWholeNumber(event.target.value);
    }
    app.ui.dirty = true;
    return;
  }

  if (field === 'empire-batch-upgrade-budget') {
    app.ui.empireBatchUpgradeBudget = event.target.value;
    return;
  }

  if (field === 'diplomacy-gift-amount') {
    app.ui.diplomacyGiftDrafts[event.target.dataset.id] = event.target.value;
    return;
  }

  if (field === 'diplomacy-tech') {
    app.ui.diplomacyTechDrafts[event.target.dataset.id] = event.target.value;
    return;
  }

  if (field === 'diplomacy-mail-subject') {
    app.ui.diplomacyComposeSubject = event.target.value;
    return;
  }

  if (field === 'diplomacy-mail-body') {
    app.ui.diplomacyComposeBody = event.target.value;
    return;
  }

  if (field === 'diplomacy-mail-participant') {
    const playerId = String(Number(event.target.value));
    if (event.target.checked) {
      app.ui.diplomacyComposeParticipants[playerId] = true;
    } else {
      delete app.ui.diplomacyComposeParticipants[playerId];
    }
    return;
  }

  if (field === 'diplomacy-reply-body') {
    app.ui.diplomacyReplyDrafts[event.target.dataset.id] = event.target.value;
    return;
  }

  if (field === 'diplomacy-bulletin-text') {
    app.ui.diplomacyBulletinDraft = event.target.value;
    return;
  }

  if (field === 'live-speed') {
    if (event.type !== 'change') {
      return;
    }
    const speed = Math.max(1, Math.min(3600, sanitizeWholeNumber(event.target.value) || 1));
    if (isMultiplayerEnabled()) {
      sendMultiplayerCommand('set_speed', { speed });
    } else {
      app.state.speed = speed;
      app.state.paused = false;
      app.ui.accumulator = 0;
    }
    return;
  }

  if (field === 'route-waypoint-type' || field === 'route-waypoint-amount') {
    const carrierId = Number(event.target.dataset.id);
    const waypointIndex = Number(event.target.dataset.index);

    if (isMultiplayerEnabled()) {
      const typeField = document.getElementById('routeWaypointType-' + carrierId + '-' + waypointIndex);
      const amountField = document.getElementById('routeWaypointAmount-' + carrierId + '-' + waypointIndex);
      const orderType = field === 'route-waypoint-type' ? event.target.value : (typeField ? typeField.value : 'none');
      if (field === 'route-waypoint-type') {
        syncWaypointAmountFieldDisabled('route', carrierId, waypointIndex, orderType);
      }
      if (field === 'route-waypoint-amount' && event.type === 'input') {
        return;
      }
      const order = normalizeWaypointOrder({
        type: orderType,
        amount: sanitizeWholeNumber(amountField ? amountField.value : event.target.value)
      });
      sendMultiplayerCommand('update_waypoint_order', {
        carrierId,
        index: waypointIndex,
        order
      });
      return;
    }

    const carrier = getCarrier(app.state, carrierId);
    if (!carrier || !carrier.route[waypointIndex]) {
      return;
    }
    const order = getWaypointOrder(carrier.route[waypointIndex]);
    if (field === 'route-waypoint-type') {
      order.type = event.target.value;
      syncWaypointAmountFieldDisabled('route', carrier.id, waypointIndex, order.type);
    } else {
      order.amount = sanitizeWholeNumber(event.target.value);
    }
    carrier.route[waypointIndex].order = normalizeWaypointOrder(order);
    app.ui.dirty = true;
  }
}

function togglePanelCollapse(panel) {
  if (panel === 'left') {
    app.ui.layout.leftCollapsed = !app.ui.layout.leftCollapsed;
    return;
  }
  if (panel === 'right') {
    app.ui.layout.rightCollapsed = !app.ui.layout.rightCollapsed;
  }
}

async function handleActionClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button) {
    return;
  }
  const action = button.dataset.action;
  app.ui.forceSelectionRender = true;

  if (action === 'toggle-pause') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('toggle_pause');
    } else {
      app.state.paused = !app.state.paused;
    }
  } else if (action === 'set-speed') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('set_speed', { speed: Number(button.dataset.speed) });
    } else {
      app.state.speed = Number(button.dataset.speed);
      app.state.paused = false;
    }
  } else if (action === 'advance-24') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('advance_24');
    } else {
      for (let index = 0; index < 24; index += 1) {
        app.advanceGameHour();
      }
    }
  } else if (action === 'save-game') {
    if (isMultiplayerEnabled()) {
      showToast('Local saves are unavailable in multiplayer.');
    } else {
      showToast(saveGame(app.state, true) === 'saved' ? 'Campaign saved to local storage.' : 'Save failed.');
    }
  } else if (action === 'new-game') {
    if (window.confirm('Start a new campaign?')) {
      if (isMultiplayerEnabled()) {
        await sendMultiplayerCommand('new_game', { seed: Date.now() });
      } else {
        app.state = normalizeGameState(createNewGame(Date.now()));
        app.ui.routeModeCarrierId = null;
        app.ui.routeOrderDrafts = {};
        app.ui.empireBatchUpgradeBudget = '100';
        app.ui.diplomacySubtab = 'relations';
        app.ui.diplomacySelectedThreadId = null;
        app.ui.diplomacyGiftDrafts = {};
        app.ui.diplomacyTechDrafts = {};
        app.ui.diplomacyComposeParticipants = {};
        app.ui.diplomacyComposeSubject = '';
        app.ui.diplomacyComposeBody = '';
        app.ui.diplomacyReplyDrafts = {};
        app.ui.diplomacyBulletinDraft = '';
        app.ui.overlayStatsOpen = false;
        app.ui.overlayHelpOpen = true;
        app.ui.overlayInfraOpen = false;
        app.ui.activeTab = 'empire';
      }
    }
  } else if (action === 'open-help') {
    app.ui.overlayInfraOpen = false;
    app.ui.overlayStatsOpen = false;
    app.ui.overlayHelpOpen = true;
  } else if (action === 'close-help') {
    app.ui.overlayHelpOpen = false;
  } else if (action === 'open-stats') {
    app.ui.overlayInfraOpen = false;
    app.ui.overlayHelpOpen = false;
    app.ui.overlayStatsOpen = true;
  } else if (action === 'close-stats') {
    app.ui.overlayStatsOpen = false;
  } else if (action === 'open-infra') {
    app.ui.overlayStatsOpen = false;
    app.ui.overlayHelpOpen = false;
    app.ui.overlayInfraOpen = true;
  } else if (action === 'close-infra') {
    app.ui.overlayInfraOpen = false;
  } else if (action === 'toggle-panel-collapse') {
    togglePanelCollapse(button.dataset.panel);
  } else if (action === 'set-tab') {
    app.ui.activeTab = button.dataset.tab;
  } else if (action === 'select-star') {
    app.state.selection = { type: 'star', id: Number(button.dataset.id) };
    centerOnWorld(getStar(app.state, Number(button.dataset.id)));
  } else if (action === 'select-carrier') {
    app.state.selection = { type: 'carrier', id: Number(button.dataset.id) };
    centerOnWorld(carrierWorldPosition(app.state, getCarrier(app.state, Number(button.dataset.id))));
  } else if (action === 'clear-selection') {
    app.state.selection = null;
    app.ui.routeModeCarrierId = null;
  } else if (action === 'center-selection') {
    centerCurrentSelection();
  } else if (action === 'upgrade-star') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('upgrade_star', { starId: Number(button.dataset.id), field: button.dataset.field });
    } else {
      upgradeSelectedStar(app.state, Number(button.dataset.id), button.dataset.field);
    }
  } else if (action === 'batch-upgrade-empire') {
    const budgetField = document.getElementById('empireBatchUpgradeBudget');
    const budget = sanitizeWholeNumber(budgetField ? budgetField.value : app.ui.empireBatchUpgradeBudget);
    app.ui.empireBatchUpgradeBudget = String(budget);
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('batch_upgrade_empire', { field: button.dataset.field, budget });
    } else {
      batchUpgradeEmpire(app.state, button.dataset.field, budget);
    }
  } else if (action === 'build-gate') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('build_gate', { starId: Number(button.dataset.id) });
    } else {
      buildGate(app.state, Number(button.dataset.id));
    }
  } else if (action === 'build-carrier') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('build_carrier', { starId: Number(button.dataset.id) });
    } else {
      buildCarrier(app.state, Number(button.dataset.id));
    }
  } else if (action === 'transfer-ships') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('transfer_ships', { carrierId: Number(button.dataset.id), amount: Number(button.dataset.amount) });
    } else {
      transferShips(app.state, Number(button.dataset.id), Number(button.dataset.amount));
    }
  } else if (action === 'set-transfer-target') {
    const carrierId = Number(button.dataset.id);
    const input = document.getElementById(button.dataset.target === 'carrier' ? 'carrierTarget-' + carrierId : 'starTarget-' + carrierId);
    const desired = sanitizeWholeNumber(input ? input.value : 0);
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('set_transfer_target', { carrierId, target: button.dataset.target, desired });
    } else {
      setTransferTarget(app.state, carrierId, button.dataset.target);
    }
  } else if (action === 'transfer-all') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('transfer_all', { carrierId: Number(button.dataset.id), target: button.dataset.target });
    } else {
      transferAllShips(app.state, Number(button.dataset.id), button.dataset.target);
    }
  } else if (action === 'toggle-route') {
    const carrierId = Number(button.dataset.id);
    getRouteOrderDraft(carrierId);
    app.ui.routeModeCarrierId = app.ui.routeModeCarrierId === carrierId ? null : carrierId;
    app.state.selection = { type: 'carrier', id: carrierId };
  } else if (action === 'launch-carrier') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('launch_carrier', { carrierId: Number(button.dataset.id) });
    } else {
      queueCarrierLaunch(app.state, getCarrier(app.state, Number(button.dataset.id)));
    }
  } else if (action === 'clear-route') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('clear_route', { carrierId: Number(button.dataset.id) });
    } else {
      clearCarrierRoute(app.state, Number(button.dataset.id));
    }
  } else if (action === 'remove-waypoint') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('remove_waypoint', { carrierId: Number(button.dataset.id), index: Number(button.dataset.index) });
    } else {
      removeWaypoint(app.state, Number(button.dataset.id), Number(button.dataset.index));
    }
  } else if (action === 'set-research') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('set_research', { tech: button.dataset.tech });
    } else {
      setResearchFocus(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
    }
  } else if (action === 'queue-research') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('queue_research', { tech: button.dataset.tech });
    } else {
      queueResearchFocus(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
    }
  } else if (action === 'clear-research-queue') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('clear_research_queue', { tech: button.dataset.tech });
    } else {
      clearResearchQueue(getPlayer(app.state, HUMAN_PLAYER_ID), button.dataset.tech);
    }
  } else if (action === 'set-diplomacy-subtab') {
    app.ui.diplomacySubtab = button.dataset.tab || 'relations';
  } else if (action === 'set-relation') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('set_relation', { targetId: Number(button.dataset.id), relation: button.dataset.relation });
    } else {
      humanSetRelation(app.state, Number(button.dataset.id), button.dataset.relation);
    }
  } else if (action === 'request-alliance') {
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('request_alliance', { targetId: Number(button.dataset.id) });
    } else {
      requestAlliance(app.state, Number(button.dataset.id));
    }
  } else if (action === 'respond-alliance-request') {
    const accept = button.dataset.accept === 'true';
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('respond_alliance_request', { requestId: Number(button.dataset.id), accept });
    } else {
      respondAllianceRequest(app.state, Number(button.dataset.id), accept);
    }
  } else if (action === 'send-credits') {
    const targetId = Number(button.dataset.id);
    const amount = sanitizeWholeNumber(app.ui.diplomacyGiftDrafts[String(targetId)] || button.dataset.amount || 0);
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('send_credits', { targetId, amount });
    } else {
      giftCredits(app.state, targetId, amount);
    }
  } else if (action === 'share-tech') {
    const targetId = Number(button.dataset.id);
    const tech = app.ui.diplomacyTechDrafts[String(targetId)] || button.dataset.tech;
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('share_tech', { targetId, tech });
    } else {
      shareTech(app.state, targetId, tech);
    }
  } else if (action === 'set-scan-sharing-all') {
    const targetId = Number(button.dataset.id);
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('set_scan_sharing', { targetId, mode: 'all', starIds: [] });
    } else {
      updateScanSharing(app.state, targetId, 'all', []);
    }
  } else if (action === 'clear-scan-sharing') {
    const targetId = Number(button.dataset.id);
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('set_scan_sharing', { targetId, mode: 'custom', starIds: [] });
    } else {
      updateScanSharing(app.state, targetId, 'custom', []);
    }
  } else if (action === 'toggle-scan-sharing-star') {
    const targetId = Number(button.dataset.id);
    const starId = Number(button.dataset.starId);
    const config = getScanSharingConfig(app.state, HUMAN_PLAYER_ID, targetId);
    let nextStarIds;
    if (config.mode === 'all') {
      nextStarIds = ownedStarsFor(app.state, HUMAN_PLAYER_ID).map((star) => star.id).filter((id) => id !== starId);
    } else {
      const present = config.starIds.includes(starId);
      nextStarIds = present ? config.starIds.filter((id) => id !== starId) : config.starIds.concat(starId);
    }
    if (isMultiplayerEnabled()) {
      await sendMultiplayerCommand('set_scan_sharing', { targetId, mode: 'custom', starIds: nextStarIds });
    } else {
      updateScanSharing(app.state, targetId, 'custom', nextStarIds);
    }
  } else if (action === 'toggle-mail-participant') {
    const playerId = String(Number(button.dataset.id));
    if (app.ui.diplomacyComposeParticipants[playerId]) {
      delete app.ui.diplomacyComposeParticipants[playerId];
    } else {
      app.ui.diplomacyComposeParticipants[playerId] = true;
    }
  } else if (action === 'create-mail-thread') {
    const participantIds = Object.keys(app.ui.diplomacyComposeParticipants).filter((key) => app.ui.diplomacyComposeParticipants[key]).map(Number);
    const subject = app.ui.diplomacyComposeSubject;
    const body = app.ui.diplomacyComposeBody;
    if (isMultiplayerEnabled()) {
      const ok = await sendMultiplayerCommand('create_mail_thread', { participantIds, subject, body });
      if (ok) {
        app.ui.diplomacyComposeParticipants = {};
        app.ui.diplomacyComposeSubject = '';
        app.ui.diplomacyComposeBody = '';
      }
    } else {
      const thread = createMailThread(app.state, participantIds, subject, body);
      if (thread) {
        app.ui.diplomacySelectedThreadId = thread.id;
        app.ui.diplomacyComposeParticipants = {};
        app.ui.diplomacyComposeSubject = '';
        app.ui.diplomacyComposeBody = '';
      }
    }
  } else if (action === 'select-mail-thread') {
    app.ui.diplomacySelectedThreadId = Number(button.dataset.id);
  } else if (action === 'reply-mail-thread') {
    const threadId = Number(button.dataset.id);
    const body = app.ui.diplomacyReplyDrafts[String(threadId)] || '';
    if (isMultiplayerEnabled()) {
      const ok = await sendMultiplayerCommand('reply_mail_thread', { threadId, body });
      if (ok) {
        delete app.ui.diplomacyReplyDrafts[String(threadId)];
      }
    } else {
      const message = replyMailThread(app.state, threadId, body);
      if (message) {
        delete app.ui.diplomacyReplyDrafts[String(threadId)];
      }
    }
  } else if (action === 'post-bulletin') {
    const textValue = app.ui.diplomacyBulletinDraft;
    if (isMultiplayerEnabled()) {
      const ok = await sendMultiplayerCommand('post_bulletin', { text: textValue });
      if (ok) {
        app.ui.diplomacyBulletinDraft = '';
      }
    } else {
      const posted = postBulletin(app.state, textValue);
      if (posted) {
        app.ui.diplomacyBulletinDraft = '';
      }
    }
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
  if (app.ui.routeModeCarrierId !== null && target.type === 'star') {
    if (isMultiplayerEnabled()) {
      sendMultiplayerCommand('queue_waypoint', {
        carrierId: app.ui.routeModeCarrierId,
        starId: target.id,
        order: getRouteOrderDraft(app.ui.routeModeCarrierId)
      });
    } else {
      queueWaypoint(app.state, app.ui.routeModeCarrierId, target.id);
    }
    return;
  }
  app.state.selection = { type: target.type, id: target.id };
  if (target.type === 'star') {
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
  const suffix = scope === 'route' ? carrierId + '-' + index : String(carrierId);
  const fieldId = scope === 'route' ? 'routeWaypointAmount-' + suffix : 'waypointOrderAmount-' + suffix;
  const amountField = document.getElementById(fieldId);
  if (!amountField) {
    return;
  }
  amountField.disabled = !waypointOrderUsesAmount(orderType);
}
