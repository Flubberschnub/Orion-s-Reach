import { app } from './app-context.js';
import { normalizeGameSettings } from './game-settings.js';
import { showToast } from './feedback.js';

const NAME_STORAGE_KEY = 'orions-reach-mp-name';
const PASSWORD_STORAGE_PREFIX = 'orions-reach-mp-password:';
const MIN_MULTIPLAYER_PLAYERS = 2;
const MAX_MULTIPLAYER_PLAYERS = 24;

export function isMultiplayerEnabled() {
  return app.net.enabled;
}

export function isMultiplayerHost() {
  return !!app.net.host;
}

export function hasRoomJoinConfig() {
  return !!readJoinConfig();
}

export function readPreferredName() {
  return localStorage.getItem(NAME_STORAGE_KEY) || 'Commander';
}

export function savePreferredName(name) {
  localStorage.setItem(NAME_STORAGE_KEY, sanitizePlayerName(name));
}

export function sanitizePlayerName(name) {
  return (name || '').trim().slice(0, 32) || 'Commander';
}

export function sanitizeRoomCode(value) {
  const normalized = String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return normalized || 'default';
}

export function sanitizePlayerCount(value) {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed)) {
    return 6;
  }
  return Math.max(MIN_MULTIPLAYER_PLAYERS, Math.min(MAX_MULTIPLAYER_PLAYERS, parsed));
}

export function rememberRoomPassword(room, password) {
  const key = PASSWORD_STORAGE_PREFIX + sanitizeRoomCode(room);
  if (password) {
    sessionStorage.setItem(key, String(password).trim().slice(0, 64));
  } else {
    sessionStorage.removeItem(key);
  }
}

export function generateRoomCode() {
  const seed = Math.random().toString(36).slice(2, 8).toUpperCase();
  return sanitizeRoomCode(seed);
}

export function clearRoomSearchParams() {
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  url.searchParams.delete('name');
  url.searchParams.delete('empire');
  window.history.replaceState({}, '', url.pathname + url.search + url.hash);
}

export function buildRoomUrl({ room, name, empire }) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('room', sanitizeRoomCode(room));
  url.searchParams.set('name', sanitizePlayerName(name));
  if (empire !== null && empire !== undefined && empire !== '') {
    url.searchParams.set('empire', String(Math.floor(Number(empire)) + 1));
  }
  return url.toString();
}

export function navigateToRoom(config) {
  window.location.href = buildRoomUrl(config);
}

export async function createRoom({ room, settings, password }) {
  const normalizedSettings = normalizeGameSettings(settings || {});
  const response = await fetch('/api/create-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      room: sanitizeRoomCode(room),
      playerCount: sanitizePlayerCount(normalizedSettings.playerCount),
      settings: normalizedSettings,
      password: String(password || '').trim().slice(0, 64)
    })
  });
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || 'Failed to create room.');
  }
  return payload.room;
}

export async function fetchRoomInfo(room) {
  const response = await fetch('/api/room-info?room=' + encodeURIComponent(sanitizeRoomCode(room)));
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || 'Unable to find that room.');
  }
  return payload.room;
}

export async function startMultiplayer(onSnapshot) {
  const config = readJoinConfig();
  if (!config) {
    return null;
  }

  const response = await fetch('/api/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      room: config.room,
      token: config.token,
      name: config.name,
      empire: config.empire,
      password: config.password
    })
  });
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || 'Failed to join multiplayer room.');
  }

  applySnapshotConfig(config, payload.snapshot);
  if (typeof onSnapshot === 'function') {
    onSnapshot(payload.snapshot.state);
  }

  if (app.net.stream) {
    app.net.stream.close();
  }
  const stream = new EventSource('/api/stream?room=' + encodeURIComponent(config.room) + '&token=' + encodeURIComponent(config.token));
  stream.onmessage = (event) => {
    const next = JSON.parse(event.data);
    app.net.connected = true;
    app.net.host = !!next.host;
    app.net.seq = next.seq || app.net.seq;
    applyRoomConfig(next.config);
    if (typeof onSnapshot === 'function') {
      onSnapshot(next.state);
    }
  };
  stream.onerror = () => {
    app.net.connected = false;
  };
  app.net.stream = stream;
  showToast('Joined room ' + config.room + ' as ' + config.name + '.');
  return payload.snapshot.state;
}

export async function sendMultiplayerCommand(command, payload) {
  if (!app.net.enabled) {
    return false;
  }
  try {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room: app.net.roomId,
        token: app.net.token,
        command,
        payload: payload || {}
      })
    });
    const body = await response.json();
    if (!response.ok || !body.ok) {
      showToast(body.error || 'Command rejected by multiplayer server.');
      return false;
    }
    return true;
  } catch (error) {
    showToast('Multiplayer command failed.');
    return false;
  }
}

function readJoinConfig() {
  const params = new URLSearchParams(window.location.search);
  const room = params.get('room');
  if (!room) {
    return null;
  }

  const normalizedRoom = sanitizeRoomCode(room);
  const storedName = readPreferredName();
  const queryName = params.get('name');
  const name = sanitizePlayerName(queryName || storedName || 'Commander');
  savePreferredName(name);

  const tokenKey = 'orions-reach-mp-token:' + normalizedRoom;
  let token = localStorage.getItem(tokenKey);
  if (!token) {
    token = createToken();
    localStorage.setItem(tokenKey, token);
  }

  const empire = parseEmpire(params.get('empire'));
  return {
    room: normalizedRoom,
    token,
    name,
    empire,
    password: sessionStorage.getItem(PASSWORD_STORAGE_PREFIX + normalizedRoom) || ''
  };
}

function parseEmpire(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const zeroBased = Math.floor(parsed) - 1;
  return zeroBased >= 0 ? zeroBased : null;
}

function createToken() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return 'client-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}

function applySnapshotConfig(joinConfig, snapshot) {
  app.net.enabled = true;
  app.net.connected = true;
  app.net.roomId = joinConfig.room;
  app.net.token = joinConfig.token;
  app.net.playerName = joinConfig.name;
  app.net.host = !!snapshot.host;
  app.net.seq = snapshot.seq || 0;
  applyRoomConfig(snapshot.config);
}

function applyRoomConfig(config) {
  app.net.playerCount = config && config.playerCount ? Number(config.playerCount) : 0;
  app.net.starCount = config && config.starCount ? Number(config.starCount) : 0;
  app.net.gameName = config && config.gameName ? String(config.gameName) : '';
  app.net.settings = config && config.settings ? config.settings : null;
}
