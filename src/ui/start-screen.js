import { app } from '../core/app-context.js';
import {
  createRoom,
  estimateStarsForPlayers,
  fetchRoomInfo,
  generateRoomCode,
  navigateToRoom,
  readPreferredName,
  savePreferredName,
  sanitizePlayerCount,
  sanitizePlayerName,
  sanitizeRoomCode
} from '../core/network.js';

let initialized = false;

export function initStartScreen() {
  cacheDom();
  if (!app.dom.startScreen || initialized) {
    return;
  }
  initialized = true;

  app.dom.hostRoomForm.addEventListener('submit', handleHostSubmit);
  app.dom.joinRoomForm.addEventListener('submit', handleJoinSubmit);
  app.dom.hostPlayerCount.addEventListener('input', updatePlayerPreview);
  app.dom.hostRoomRefreshBtn.addEventListener('click', () => {
    app.dom.hostRoomCode.value = generateRoomCode();
  });
  app.dom.commanderName.addEventListener('change', () => {
    app.dom.commanderName.value = sanitizePlayerName(app.dom.commanderName.value);
    savePreferredName(app.dom.commanderName.value);
  });
  app.dom.localSkirmishBtn.addEventListener('click', enterLocalSkirmish);

  if (!app.dom.commanderName.value) {
    app.dom.commanderName.value = readPreferredName();
  }
  if (!app.dom.hostRoomCode.value) {
    app.dom.hostRoomCode.value = generateRoomCode();
  }
  updatePlayerPreview();
}

export function openStartScreen(options = {}) {
  cacheDom();
  if (!app.dom.startScreen) {
    return;
  }
  app.ui.startScreenOpen = true;
  app.dom.appShell.dataset.startScreen = 'open';
  app.dom.startScreen.classList.remove('hidden');
  app.dom.startScreen.setAttribute('aria-hidden', 'false');

  if (!app.dom.commanderName.value) {
    app.dom.commanderName.value = readPreferredName();
  }
  if (!app.dom.hostRoomCode.value) {
    app.dom.hostRoomCode.value = generateRoomCode();
  }
  if (options.suggestedRoom) {
    const suggestedRoom = sanitizeRoomCode(options.suggestedRoom);
    app.dom.joinRoomCode.value = suggestedRoom;
    if (!app.dom.hostRoomCode.value) {
      app.dom.hostRoomCode.value = suggestedRoom;
    }
  }
  updatePlayerPreview();
  setNotice(options.message || 'Create a room for a fresh match or join a command already in progress.', options.message ? 'error' : 'info');
}

export function closeStartScreen() {
  cacheDom();
  if (!app.dom.startScreen) {
    return;
  }
  app.ui.startScreenOpen = false;
  app.dom.appShell.dataset.startScreen = 'closed';
  app.dom.startScreen.classList.add('hidden');
  app.dom.startScreen.setAttribute('aria-hidden', 'true');
  setNotice('', 'info');
}

function cacheDom() {
  app.dom.startScreen = app.dom.startScreen || document.getElementById('startScreen');
  app.dom.startNotice = app.dom.startNotice || document.getElementById('startNotice');
  app.dom.commanderName = app.dom.commanderName || document.getElementById('commanderName');
  app.dom.hostRoomForm = app.dom.hostRoomForm || document.getElementById('hostRoomForm');
  app.dom.hostRoomCode = app.dom.hostRoomCode || document.getElementById('hostRoomCode');
  app.dom.hostRoomRefreshBtn = app.dom.hostRoomRefreshBtn || document.getElementById('hostRoomRefreshBtn');
  app.dom.hostPlayerCount = app.dom.hostPlayerCount || document.getElementById('hostPlayerCount');
  app.dom.hostPlayerCountValue = app.dom.hostPlayerCountValue || document.getElementById('hostPlayerCountValue');
  app.dom.hostStarCount = app.dom.hostStarCount || document.getElementById('hostStarCount');
  app.dom.joinRoomForm = app.dom.joinRoomForm || document.getElementById('joinRoomForm');
  app.dom.joinRoomCode = app.dom.joinRoomCode || document.getElementById('joinRoomCode');
  app.dom.localSkirmishBtn = app.dom.localSkirmishBtn || document.getElementById('localSkirmishBtn');
}

function currentCommanderName() {
  const name = sanitizePlayerName(app.dom.commanderName.value);
  app.dom.commanderName.value = name;
  savePreferredName(name);
  return name;
}

function updatePlayerPreview() {
  const count = sanitizePlayerCount(app.dom.hostPlayerCount.value);
  app.dom.hostPlayerCount.value = String(count);
  app.dom.hostPlayerCountValue.textContent = count + ' players';
  app.dom.hostStarCount.textContent = estimateStarsForPlayers(count) + ' stars';
}

function setBusy(isBusy) {
  if (!app.dom.startScreen) {
    return;
  }
  app.dom.startScreen.dataset.busy = isBusy ? 'true' : 'false';
  app.dom.hostRoomForm.querySelectorAll('button, input').forEach((element) => {
    element.disabled = isBusy;
  });
  app.dom.joinRoomForm.querySelectorAll('button, input').forEach((element) => {
    element.disabled = isBusy;
  });
  app.dom.localSkirmishBtn.disabled = isBusy;
}

function setNotice(message, tone) {
  if (!app.dom.startNotice) {
    return;
  }
  app.dom.startNotice.textContent = message || '';
  app.dom.startNotice.dataset.tone = tone || 'info';
  app.dom.startNotice.classList.toggle('hidden', !message);
}

async function handleHostSubmit(event) {
  event.preventDefault();
  const rawRoom = String(app.dom.hostRoomCode.value || '').trim();
  if (rawRoom && !/[a-zA-Z0-9_-]/.test(rawRoom)) {
    setNotice('Enter a valid room code for the new room.', 'error');
    return;
  }
  const name = currentCommanderName();
  const room = sanitizeRoomCode(rawRoom || generateRoomCode());
  const playerCount = sanitizePlayerCount(app.dom.hostPlayerCount.value);
  app.dom.hostRoomCode.value = room;
  setBusy(true);
  setNotice('Creating room ' + room + ' for ' + playerCount + ' commanders...', 'info');
  try {
    const roomInfo = await createRoom({ room, playerCount });
    navigateToRoom({ room: roomInfo.roomId, name });
  } catch (error) {
    setNotice(error.message || 'Failed to create room.', 'error');
    setBusy(false);
  }
}

async function handleJoinSubmit(event) {
  event.preventDefault();
  const rawRoom = String(app.dom.joinRoomCode.value || '').trim();
  if (!rawRoom) {
    setNotice('Enter a room code to join.', 'error');
    return;
  }
  if (!/[a-zA-Z0-9_-]/.test(rawRoom)) {
    setNotice('Enter a valid room code.', 'error');
    return;
  }
  const name = currentCommanderName();
  const room = sanitizeRoomCode(rawRoom);
  app.dom.joinRoomCode.value = room;
  setBusy(true);
  setNotice('Checking room ' + room + '...', 'info');
  try {
    await fetchRoomInfo(room);
    navigateToRoom({ room, name });
  } catch (error) {
    setNotice(error.message || 'Unable to join that room.', 'error');
    setBusy(false);
  }
}

function enterLocalSkirmish() {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('local', '1');
  window.location.href = url.toString();
}
