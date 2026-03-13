import { app } from "./core/app-context.js";
import { REAL_MS_PER_GAME_HOUR } from "./core/config.js";
import { createNewGame, ensureSelectionIsValid, loadGame, normalizeGameState, recomputeCaches } from "./game/model.js";
import { advanceGameHour, evaluateVictory } from "./game/systems.js";
import { bindUi } from "./input/controller.js";
import { renderHud } from "./ui/hud.js";
import { buildBackgroundStars, renderScene, resizeCanvas } from "./render/scene.js";

window.addEventListener("load", init);

function init() {
  cacheDom();
  app.onResize = resizeCanvas;
  app.advanceGameHour = stepGameHour;
  buildBackgroundStars();
  bindUi();

  const loaded = loadGame();
  app.state = normalizeGameState(loaded || createNewGame(Date.now()));
  app.ui.overlayHelpOpen = !loaded;
  recomputeCaches(app.state);
  ensureSelectionIsValid(app.state);
  resizeCanvas();
  app.ui.dirty = true;
  requestAnimationFrame(frame);
}

function cacheDom() {
  app.dom.appShell = document.getElementById("appShell");
  app.dom.topbar = document.getElementById("topbar");
  app.dom.leftPanel = document.getElementById("leftPanel");
  app.dom.rightPanel = document.getElementById("rightPanel");
  app.dom.bottomPanel = document.getElementById("bottomPanel");
  app.dom.leftPanelToggleBtn = document.getElementById("leftPanelToggleBtn");
  app.dom.rightPanelToggleBtn = document.getElementById("rightPanelToggleBtn");
  app.dom.bottomPanelToggleBtn = document.getElementById("bottomPanelToggleBtn");
  app.dom.bottomPanelExpandBtn = document.getElementById("bottomPanelExpandBtn");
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

function frame(timestamp) {
  if (!app.ui.frameLast) {
    app.ui.frameLast = timestamp;
  }

  const delta = Math.min(250, timestamp - app.ui.frameLast);
  app.ui.frameLast = timestamp;

  if (app.state.running && !app.state.paused) {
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

function stepGameHour() {
  advanceGameHour(app.state);
  recomputeCaches(app.state);
  ensureSelectionIsValid(app.state);
  evaluateVictory(app.state);
  app.ui.dirty = true;
}