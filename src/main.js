import { app } from './core/app-context.js';
import { REAL_MS_PER_GAME_HOUR } from './core/config.js';
import { showToast } from './core/feedback.js';
import { clearRoomSearchParams, hasRoomJoinConfig, startMultiplayer } from './core/network.js';
import { createNewGame, ensureSelectionIsValid, getCarrier, loadGame, normalizeGameState, recomputeCaches } from './game/model.js';
import { advanceGameHour, evaluateVictory } from './game/systems.js';
import { bindUi } from './input/controller.js';
import { buildBackgroundStars, renderScene, resizeCanvas } from './render/scene.js';
import { closeStartScreen, initStartScreen, openStartScreen } from './ui/start-screen.js';
import { renderHud } from './ui/hud.js';

window.addEventListener('load', () => {
  init().catch((error) => {
    console.error(error);
    showToast(error.message || 'Initialization failed.');
  });
});

async function init() {
  cacheDom();
  app.onResize = resizeCanvas;
  app.advanceGameHour = stepGameHour;
  buildBackgroundStars();
  bindUi();
  initStartScreen();

  const params = new URLSearchParams(window.location.search);
  const forceLocal = params.get('local') === '1';
  const wantsMultiplayer = hasRoomJoinConfig();
  const failedRoom = params.get('room');
  let multiplayerError = null;

  if (wantsMultiplayer) {
    try {
      await startMultiplayer(applyAuthoritativeState);
      closeStartScreen();
      app.ui.overlayHelpOpen = false;
    } catch (error) {
      console.error(error);
      multiplayerError = error;
      clearRoomSearchParams();
    }
  }

  if (!app.state) {
    if (forceLocal) {
      const loaded = loadGame();
      app.state = normalizeGameState(loaded || createNewGame(Date.now()));
      app.ui.overlayHelpOpen = !loaded;
      recomputeCaches(app.state);
      ensureSelectionIsValid(app.state);
      closeStartScreen();
    } else {
      preparePreviewState();
      app.ui.overlayHelpOpen = false;
      app.ui.overlayStatsOpen = false;
      app.ui.overlayInfraOpen = false;
      openStartScreen({
        message: multiplayerError ? (multiplayerError.message || 'Unable to join that room.') : '',
        suggestedRoom: failedRoom || ''
      });
    }
  }

  resizeCanvas();
  app.ui.dirty = true;
  requestAnimationFrame(frame);
}

function cacheDom() {
  app.dom.appShell = document.getElementById('appShell');
  app.dom.topbar = document.getElementById('topbar');
  app.dom.leftPanel = document.getElementById('leftPanel');
  app.dom.rightPanel = document.getElementById('rightPanel');
  app.dom.leftPanelToggleBtn = document.getElementById('leftPanelToggleBtn');
  app.dom.rightPanelToggleBtn = document.getElementById('rightPanelToggleBtn');
  app.dom.canvas = document.getElementById('galaxyCanvas');
  app.ctx = app.dom.canvas.getContext('2d');
  app.dom.clockLabel = document.getElementById('clockLabel');
  app.dom.creditsLabel = document.getElementById('creditsLabel');
  app.dom.researchLabel = document.getElementById('researchLabel');
  app.dom.networkLabel = document.getElementById('networkLabel');
  app.dom.selectionContent = document.getElementById('selectionContent');
  app.dom.tabContent = document.getElementById('tabContent');
  app.dom.tabStrip = document.getElementById('tabStrip');
  app.dom.pauseBtn = document.getElementById('pauseBtn');
  app.dom.speedSelect = document.getElementById('speedSelect');
  app.dom.helpOverlay = document.getElementById('helpOverlay');
  app.dom.statsOverlay = document.getElementById('statsOverlay');
  app.dom.statsContent = document.getElementById('statsContent');
  app.dom.infraOverlay = document.getElementById('infraOverlay');
  app.dom.infraContent = document.getElementById('infraContent');
  app.dom.toast = document.getElementById('toast');
  app.dom.waypointBanner = document.getElementById('waypointBanner');
}

function preparePreviewState() {
  app.state = normalizeGameState(createNewGame(Date.now()));
  app.state.paused = true;
  app.state.started = false;
  recomputeCaches(app.state);
  ensureSelectionIsValid(app.state);
}

function frame(timestamp) {
  if (!app.ui.frameLast) {
    app.ui.frameLast = timestamp;
  }

  const delta = Math.min(250, timestamp - app.ui.frameLast);
  app.ui.frameLast = timestamp;

  if (!app.net.enabled && app.state.running && !app.state.paused) {
    app.ui.accumulator += delta;
    const interval = REAL_MS_PER_GAME_HOUR / app.state.speed;
    while (app.ui.accumulator >= interval) {
      stepGameHour();
      app.ui.accumulator -= interval;
    }
  }

  if (app.ui.toastTimer > 0) {
    app.ui.toastTimer -= delta;
    if (app.ui.toastTimer <= 0) {
      app.dom.toast.classList.add('hidden');
    }
  }

  renderScene();
  if (!app.ui.startScreenOpen && app.ui.dirty) {
    renderHud();
    app.ui.dirty = false;
  }

  requestAnimationFrame(frame);
}

function stepGameHour() {
  advanceGameHour(app.state);
  recomputeCaches(app.state);
  ensureSelectionIsValid(app.state);
  evaluateVictory(app.state);
  app.ui.dirty = true;
}

function applyAuthoritativeState(nextState) {
  const previousSelection = app.state ? app.state.selection : null;
  app.state = normalizeGameState(nextState);
  app.state.selection = previousSelection;
  recomputeCaches(app.state);
  ensureSelectionIsValid(app.state);
  if (app.ui.routeModeCarrierId !== null && !getCarrier(app.state, app.ui.routeModeCarrierId)) {
    app.ui.routeModeCarrierId = null;
  }
  app.ui.dirty = true;
}
