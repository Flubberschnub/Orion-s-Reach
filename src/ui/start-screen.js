import { app } from '../core/app-context.js';
import {
  CREATE_GAME_GENERAL_FIELDS,
  CREATE_GAME_SECTIONS,
  GALAXY_PROFILE_LOCKED_FIELDS,
  estimateStarsForSettings,
  formatTicksPerHour,
  getGalaxyProfilePreset,
  normalizeGameSettings
} from '../core/game-settings.js';
import {
  createRoom,
  fetchRoomInfo,
  generateRoomCode,
  navigateToRoom,
  readPreferredName,
  rememberRoomPassword,
  savePreferredName,
  sanitizePlayerName,
  sanitizeRoomCode
} from '../core/network.js';

let initialized = false;

export function initStartScreen() {
  cacheDom();
  if (!app.dom.startScreen || initialized) {
    return;
  }
  renderHostRoomForm();
  cacheDynamicDom();
  initialized = true;

  app.dom.hostRoomForm.addEventListener('submit', handleHostSubmit);
  app.dom.hostRoomForm.addEventListener('input', handleHostFormInput);
  app.dom.hostRoomForm.addEventListener('change', handleHostFormInput);
  app.dom.hostRoomRefreshBtn.addEventListener('click', () => {
    app.dom.hostRoomCode.value = generateRoomCode();
  });
  app.dom.joinRoomForm.addEventListener('submit', handleJoinSubmit);
  app.dom.commanderName.addEventListener('change', () => {
    app.dom.commanderName.value = sanitizePlayerName(app.dom.commanderName.value);
    savePreferredName(app.dom.commanderName.value);
  });

  if (!app.dom.commanderName.value) {
    app.dom.commanderName.value = readPreferredName();
  }
  if (!app.dom.hostRoomCode.value) {
    app.dom.hostRoomCode.value = generateRoomCode();
  }
  syncSettingDependencies();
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
  syncSettingDependencies();
  updatePlayerPreview();
  setNotice(options.message || 'Create a room with custom rules or join one already in progress.', options.message ? 'error' : 'info');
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
  app.dom.joinRoomForm = app.dom.joinRoomForm || document.getElementById('joinRoomForm');
  app.dom.joinRoomCode = app.dom.joinRoomCode || document.getElementById('joinRoomCode');
  app.dom.joinRoomPassword = app.dom.joinRoomPassword || document.getElementById('joinRoomPassword');
}

function cacheDynamicDom() {
  app.dom.hostRoomCode = document.getElementById('hostRoomCode');
  app.dom.hostRoomPassword = document.getElementById('hostRoomPassword');
  app.dom.hostRoomRefreshBtn = document.getElementById('hostRoomRefreshBtn');
  app.dom.hostPlayerCountValue = document.getElementById('hostPlayerCountValue');
  app.dom.hostStarCount = document.getElementById('hostStarCount');
  app.dom.hostSpeedValue = document.getElementById('hostSpeedValue');
  app.dom.hostProfileValue = document.getElementById('hostProfileValue');
  app.dom.hostAllianceDelayField = document.getElementById(fieldId('allianceBreakDelayHours'));
  app.dom.techExperimentationStart = document.getElementById(fieldId('startingTech.experimentation'));
  app.dom.techExperimentationCost = document.getElementById(fieldId('researchCosts.experimentation'));
  app.dom.techTerraformingStart = document.getElementById(fieldId('startingTech.terraforming'));
  app.dom.techTerraformingCost = document.getElementById(fieldId('researchCosts.terraforming'));
}

function renderHostRoomForm() {
  const defaults = normalizeGameSettings();
  app.dom.hostRoomForm.innerHTML = [
    '<div class="start-card-header start-card-header-row">',
    '  <div>',
    '    <span class="eyebrow">Host</span>',
    '    <strong>Create Game</strong>',
    '    <div class="start-note">Build a room with server-authoritative rules and launch it once your commanders are ready.</div>',
    '  </div>',
    '  <div class="start-metrics start-metrics-compact">',
    '    <div class="start-metric"><span class="small-print">Players</span><strong id="hostPlayerCountValue">6 Players</strong></div>',
    '    <div class="start-metric"><span class="small-print">Stars</span><strong id="hostStarCount">54 Stars</strong></div>',
    '    <div class="start-metric"><span class="small-print">Ticks / Hr</span><strong id="hostSpeedValue">1 / hr</strong></div>',
    '    <div class="start-metric"><span class="small-print">Profile</span><strong id="hostProfileValue">Custom</strong></div>',
    '  </div>',
    '</div>',
    '<div class="start-settings-scroll">',
    '  <section class="start-section">',
    '    <h3 class="start-section-title">Room Setup</h3>',
    '    <div class="start-settings-grid start-settings-grid-tight">',
    renderRoomFieldMarkup(),
    CREATE_GAME_GENERAL_FIELDS.map((field) => renderFieldMarkup(field, readFieldValue(defaults, field.path))).join(''),
    '    </div>',
    '  </section>',
    CREATE_GAME_SECTIONS.map((section) => renderSectionMarkup(section, defaults)).join(''),
    '</div>',
    '<div class="start-submit-row">',
    '  <button class="action-btn primary start-submit" type="submit">Create Room</button>',
    '</div>'
  ].join('');
}

function renderRoomFieldMarkup() {
  return [
    '<label class="field-stack">',
    '  <span class="small-print">Room Code</span>',
    '  <div class="start-inline-field">',
    '    <input class="field-input start-input" id="hostRoomCode" name="room" type="text" maxlength="24" autocomplete="off" placeholder="ROOM42">',
    '    <button class="micro-btn" id="hostRoomRefreshBtn" type="button">Randomize</button>',
    '  </div>',
    '  <span class="start-setting-help">Share this code with the room you want people to join.</span>',
    '</label>',
    '<label class="field-stack">',
    '  <span class="small-print">Password</span>',
    '  <input class="field-input start-input" id="hostRoomPassword" name="password" type="password" maxlength="64" autocomplete="new-password" placeholder="Optional room password">',
    '  <span class="start-setting-help">Optional join password for private rooms.</span>',
    '</label>'
  ].join('');
}

function renderSectionMarkup(section, settings) {
  return [
    '<section class="start-section">',
    '  <h3 class="start-section-title">' + section.title + '</h3>',
    '  <div class="start-settings-grid">',
    section.fields.map((field) => renderFieldMarkup(field, readFieldValue(settings, field.path))).join(''),
    '  </div>',
    '</section>'
  ].join('');
}

function renderFieldMarkup(field, value) {
  const id = fieldId(field.path);
  const wrapperClass = field.fullWidth ? 'field-stack grid-span-full' : 'field-stack';
  const help = field.help ? '<span class="start-setting-help">' + field.help + '</span>' : '';
  if (field.type === 'textarea') {
    return [
      '<label class="' + wrapperClass + '">',
      '  <span class="small-print">' + field.label + '</span>',
      '  <textarea class="field-input start-input start-textarea" id="' + id + '" name="settings.' + field.path + '" rows="5" maxlength="480" placeholder="' + (field.placeholder || '') + '">' + String(value || '') + '</textarea>',
      help,
      '</label>'
    ].join('');
  }
  if (field.type === 'select') {
    return [
      '<label class="' + wrapperClass + '">',
      '  <span class="small-print">' + field.label + '</span>',
      '  <select class="field-input start-input" id="' + id + '" name="settings.' + field.path + '">',
      field.options.map((option) => renderOptionMarkup(option, value)).join(''),
      '  </select>',
      help,
      '</label>'
    ].join('');
  }
  return [
    '<label class="' + wrapperClass + '">',
    '  <span class="small-print">' + field.label + '</span>',
    '  <input class="field-input start-input" id="' + id + '" name="settings.' + field.path + '" type="' + (field.type || 'text') + '" maxlength="48" placeholder="' + (field.placeholder || '') + '" value="' + String(value || '') + '">',
    help,
    '</label>'
  ].join('');
}

function renderOptionMarkup(option, selectedValue) {
  const value = String(option.value);
  const selected = String(selectedValue) === value ? ' selected' : '';
  return '<option value="' + value + '"' + selected + '>' + option.label + '</option>';
}

function fieldId(path) {
  return 'hostSetting-' + path.replace(/\./g, '-');
}

function readFieldValue(settings, path) {
  return path.split('.').reduce((current, segment) => {
    if (current === null || current === undefined) {
      return undefined;
    }
    return current[segment];
  }, settings);
}

function currentCommanderName() {
  const name = sanitizePlayerName(app.dom.commanderName.value);
  app.dom.commanderName.value = name;
  savePreferredName(name);
  return name;
}

function currentHostSettings() {
  const formData = new FormData(app.dom.hostRoomForm);
  const settings = {};
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith('settings.')) {
      continue;
    }
    assignPathValue(settings, key.slice('settings.'.length), value);
  }
  return normalizeGameSettings(settings);
}

function assignPathValue(target, path, value) {
  const segments = path.split('.');
  let cursor = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    if (!cursor[segment] || typeof cursor[segment] !== 'object') {
      cursor[segment] = {};
    }
    cursor = cursor[segment];
  }
  cursor[segments[segments.length - 1]] = value;
}

function updatePlayerPreview() {
  const settings = currentHostSettings();
  app.dom.hostPlayerCountValue.textContent = settings.playerCount + ' Players';
  app.dom.hostStarCount.textContent = estimateStarsForSettings(settings) + ' Stars';
  app.dom.hostSpeedValue.textContent = formatTicksPerHour(settings.startingSpeed);
}

function syncSettingDependencies() {
  const settings = currentHostSettings();
  const profile = getGalaxyProfilePreset(settings.galaxyProfile);
  if (app.dom.hostProfileValue) {
    app.dom.hostProfileValue.textContent = profile.label;
  }
  const profileLocked = settings.galaxyProfile !== 'custom';
  GALAXY_PROFILE_LOCKED_FIELDS.forEach((path) => {
    const field = document.getElementById(fieldId(path));
    if (!field) {
      return;
    }
    if (profileLocked) {
      field.value = String(readFieldValue(settings, path));
      field.disabled = true;
      field.title = 'Controlled by the ' + profile.label + ' galaxy profile.';
    } else {
      field.disabled = false;
      field.removeAttribute('title');
    }
  });
  if (app.dom.hostAllianceDelayField) {
    app.dom.hostAllianceDelayField.disabled = !settings.formalAlliances;
  }
  if (app.dom.techExperimentationStart) {
    app.dom.techExperimentationStart.disabled = !settings.experimentationEnabled;
  }
  if (app.dom.techExperimentationCost) {
    app.dom.techExperimentationCost.disabled = !settings.experimentationEnabled;
  }
  if (app.dom.techTerraformingStart) {
    app.dom.techTerraformingStart.disabled = !settings.terraformingEnabled;
  }
  if (app.dom.techTerraformingCost) {
    app.dom.techTerraformingCost.disabled = !settings.terraformingEnabled;
  }
}

function handleHostFormInput() {
  syncSettingDependencies();
  updatePlayerPreview();
}

function setBusy(isBusy) {
  if (!app.dom.startScreen) {
    return;
  }
  app.dom.startScreen.dataset.busy = isBusy ? 'true' : 'false';
  app.dom.hostRoomForm.querySelectorAll('button, input, select, textarea').forEach((element) => {
    element.disabled = isBusy;
  });
  app.dom.joinRoomForm.querySelectorAll('button, input').forEach((element) => {
    element.disabled = isBusy;
  });
  if (!isBusy) {
    syncSettingDependencies();
  }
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
  if (rawRoom && !/^[a-zA-Z0-9_-]+$/.test(rawRoom)) {
    setNotice('Enter a valid room code for the new room.', 'error');
    return;
  }
  const name = currentCommanderName();
  const room = sanitizeRoomCode(rawRoom || generateRoomCode());
  const password = String(app.dom.hostRoomPassword.value || '').trim().slice(0, 64);
  const settings = currentHostSettings();
  app.dom.hostRoomCode.value = room;
  setBusy(true);
  setNotice('Creating room ' + room + ' for ' + settings.playerCount + ' commanders...', 'info');
  try {
    const roomInfo = await createRoom({ room, settings, password });
    rememberRoomPassword(roomInfo.roomId, password);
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
  if (!/^[a-zA-Z0-9_-]+$/.test(rawRoom)) {
    setNotice('Enter a valid room code.', 'error');
    return;
  }
  const room = sanitizeRoomCode(rawRoom);
  const password = String(app.dom.joinRoomPassword.value || '').trim().slice(0, 64);
  const name = currentCommanderName();
  app.dom.joinRoomCode.value = room;
  setBusy(true);
  setNotice('Checking room ' + room + '...', 'info');
  try {
    const roomInfo = await fetchRoomInfo(room);
    if (roomInfo.protected && !password) {
      throw new Error('This room requires a password.');
    }
    rememberRoomPassword(room, password);
    navigateToRoom({ room, name });
  } catch (error) {
    setNotice(error.message || 'Unable to join that room.', 'error');
    setBusy(false);
  }
}
