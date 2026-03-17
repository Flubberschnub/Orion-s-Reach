import { app } from './core/app-context.js';
import { showToast } from './core/feedback.js';
import { clearRoomSearchParams, hasRoomJoinConfig, startMultiplayer } from './core/network.js';
import { createNewGame, ensureSelectionIsValid, getCarrier, normalizeGameState, recomputeCaches } from './game/model.js';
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
  buildBackgroundStars();
  bindUi();
  initStartScreen();

  const params = new URLSearchParams(window.location.search);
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
    preparePreviewState();
    app.ui.overlayHelpOpen = false;
    app.ui.overlayStatsOpen = false;
    app.ui.overlayInfraOpen = false;
    openStartScreen({
      message: multiplayerError ? (multiplayerError.message || 'Unable to join that room.') : '',
      suggestedRoom: failedRoom || ''
    });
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
