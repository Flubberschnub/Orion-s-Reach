import { app } from './app-context.js';
import { showToast } from './feedback.js';

const NAME_STORAGE_KEY = 'orions-reach-mp-name';

export function isMultiplayerEnabled() {
  return app.net.enabled;
}

export function isMultiplayerHost() {
  return !!app.net.host;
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
      empire: config.empire
    })
  });
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || 'Failed to join multiplayer room.');
  }

  app.net.enabled = true;
  app.net.connected = true;
  app.net.roomId = config.room;
  app.net.token = config.token;
  app.net.playerName = config.name;
  app.net.host = !!payload.snapshot.host;
  app.net.seq = payload.snapshot.seq || 0;

  if (typeof onSnapshot === 'function') {
    onSnapshot(payload.snapshot.state);
  }

  const stream = new EventSource('/api/stream?room=' + encodeURIComponent(config.room) + '&token=' + encodeURIComponent(config.token));
  stream.onmessage = (event) => {
    const next = JSON.parse(event.data);
    app.net.connected = true;
    app.net.host = !!next.host;
    app.net.seq = next.seq || app.net.seq;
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

  const normalizedRoom = room.trim() || 'default';
  const storedName = localStorage.getItem(NAME_STORAGE_KEY) || '';
  const queryName = params.get('name');
  const name = (queryName || storedName || 'Commander').trim() || 'Commander';
  localStorage.setItem(NAME_STORAGE_KEY, name);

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
    empire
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
  if (zeroBased < 0 || zeroBased > 3) {
    return null;
  }
  return zeroBased;
}

function createToken() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return 'client-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}
