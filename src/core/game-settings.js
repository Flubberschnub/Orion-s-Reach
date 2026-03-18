import { TECHS } from './config.js';

const TECH_IDS = TECHS.map((tech) => tech.id);

export const MIN_TICKS_PER_HOUR = 1;
export const MAX_TICKS_PER_HOUR = 3600;

export const GALAXY_PROFILE_PRESETS = {
  custom: {
    value: 'custom',
    label: 'Custom',
    summary: 'Manual control over the galaxy layout and visibility settings.',
    overrides: {}
  },
  bright_empire: {
    value: 'bright_empire',
    label: 'Bright Empire',
    summary: 'Open information, clear approaches, and fewer murky hiding places.',
    overrides: {
      mapArchetype: 'ring',
      startingDistance: 'medium',
      resourceRichness: 'standard',
      wormholes: 'standard',
      darkGalaxy: 'disabled'
    }
  },
  hunters_void: {
    value: 'hunters_void',
    label: "Hunter's Void",
    summary: 'Dark clustered space with murky sectors and dangerous approach corridors.',
    overrides: {
      mapArchetype: 'archipelago',
      startingDistance: 'wide',
      resourceRichness: 'standard',
      wormholes: 'standard',
      darkGalaxy: 'dark_galaxy'
    }
  },
  iron_corridor: {
    value: 'iron_corridor',
    label: 'Iron Corridor',
    summary: 'Twin power blocs, fast corridors, and front lines that stay legible.',
    overrides: {
      mapArchetype: 'twin_core',
      startingDistance: 'medium',
      resourceRichness: 'standard',
      wormholes: 'standard',
      darkGalaxy: 'dark_start'
    }
  },
  shattered_halo: {
    value: 'shattered_halo',
    label: 'Shattered Halo',
    summary: 'Fragmented outer clusters with delayed contact and sparse outer reaches.',
    overrides: {
      mapArchetype: 'archipelago',
      startingDistance: 'wide',
      resourceRichness: 'sparse',
      wormholes: 'none',
      darkGalaxy: 'dark_start'
    }
  }
};

export const GALAXY_PROFILE_OPTIONS = Object.values(GALAXY_PROFILE_PRESETS).map((profile) => ({ value: profile.value, label: profile.label }));
export const GALAXY_PROFILE_LOCKED_FIELDS = ['mapArchetype', 'startingDistance', 'resourceRichness', 'wormholes', 'darkGalaxy'];

export const GAME_SETTINGS_DEFAULTS = {
  gameName: '',
  description: '',
  playerCount: 6,
  autoStart: 'manual',
  startingSpeed: 1,
  starsPerPlayer: 9,
  galaxyProfile: 'custom',
  mapArchetype: 'random',
  startingDistance: 'medium',
  resourceRichness: 'standard',
  gateBuild: 'standard',
  randomGates: 'none',
  wormholes: 'standard',
  darkGalaxy: 'dark_start',
  formalAlliances: true,
  allianceBreakDelayHours: 24,
  tradeScanning: false,
  tradeCost: 'scaled_25',
  startingCash: 80,
  startingHomeworldShips: 24,
  startingCarrierShips: 8,
  startingEconomy: 2,
  startingIndustry: 3,
  startingScience: 2,
  developmentCosts: {
    economy: 'standard',
    industry: 'standard',
    science: 'standard'
  },
  carrierCost: 25,
  experimentationEnabled: true,
  terraformingEnabled: true,
  startingTech: Object.fromEntries(TECH_IDS.map((techId) => [techId, 1])),
  researchCosts: Object.fromEntries(TECH_IDS.map((techId) => [techId, 'standard']))
};

function choice(value, label) {
  return { value, label };
}

function describeTickCadence(value) {
  if (value <= 1) {
    return '1h';
  }
  const secondsPerTick = 3600 / value;
  if (secondsPerTick >= 60) {
    const minutesPerTick = secondsPerTick / 60;
    const roundedMinutes = Math.abs(minutesPerTick - Math.round(minutesPerTick)) < 0.01
      ? Math.round(minutesPerTick)
      : Math.round(minutesPerTick * 10) / 10;
    return String(roundedMinutes) + 'm';
  }
  const roundedSeconds = Math.abs(secondsPerTick - Math.round(secondsPerTick)) < 0.01
    ? Math.round(secondsPerTick)
    : Math.round(secondsPerTick * 10) / 10;
  return String(roundedSeconds) + 's';
}

function ticksPerHourOption(value) {
  const noun = value === 1 ? 'Tick' : 'Ticks';
  return choice(value, value + ' ' + noun + ' / Hour (' + describeTickCadence(value) + ')');
}

export const TICKS_PER_HOUR_OPTIONS = [1, 2, 4, 6, 12, 24, 60, 120, 360, 3600].map(ticksPerHourOption);

export function clampTicksPerHour(value, fallback = GAME_SETTINGS_DEFAULTS.startingSpeed) {
  const parsed = parseInteger(value, fallback);
  return Math.max(MIN_TICKS_PER_HOUR, Math.min(MAX_TICKS_PER_HOUR, parsed));
}

export function formatTicksPerHour(value) {
  const ticksPerHour = clampTicksPerHour(value);
  const cadence = describeTickCadence(ticksPerHour);
  return ticksPerHour + ' / hr' + (cadence === '1h' ? '' : ' (' + cadence + ')');
}

export const CREATE_GAME_GENERAL_FIELDS = [
  {
    path: 'gameName',
    label: 'Game Name',
    type: 'text',
    placeholder: "Commander match",
    help: 'Name shown in the lobby and room info.',
    fullWidth: true
  },
  {
    path: 'description',
    label: 'Description',
    type: 'textarea',
    placeholder: 'Describe the rules, pacing, or any house expectations for the room.',
    help: 'Optional room notes for your commanders.',
    fullWidth: true
  },
  {
    path: 'playerCount',
    label: 'Players',
    type: 'select',
    options: Array.from({ length: 23 }, (_, index) => {
      const value = index + 2;
      return choice(value, value + ' Players');
    }),
    help: 'More players means a larger galaxy and more total empires.'
  },
  {
    path: 'autoStart',
    label: 'Auto Start',
    type: 'select',
    options: [
      choice('manual', 'Host Starts Manually'),
      choice('full', 'Start When Full')
    ],
    help: 'Whether the room should begin automatically once every slot is claimed.'
  },
  {
    path: 'startingSpeed',
    label: 'Ticks Per Hour',
    type: 'select',
    options: TICKS_PER_HOUR_OPTIONS,
    help: 'How many game ticks advance during each real-world hour after the room starts.'
  }
];

export const CREATE_GAME_SECTIONS = [
  {
    title: 'Galaxy Settings',
    fields: [
      {
        path: 'starsPerPlayer',
        label: 'Stars Per Player',
        type: 'select',
        options: [6, 9, 12, 18, 24].map((value) => choice(value, value + ' Stars')),
        help: 'Controls galaxy scale directly. Total stars are players times this value.'
      },
      {
        path: 'galaxyProfile',
        label: 'Galaxy Profile',
        type: 'select',
        options: GALAXY_PROFILE_OPTIONS,
        help: 'Named profiles lock the visibility and geography controls below so the galaxy keeps a coherent identity.'
      },
      {
        path: 'mapArchetype',
        label: 'Map Archetype',
        type: 'select',
        options: [
          choice('random', 'Random Archetype'),
          choice('ring', 'Ring Galaxy'),
          choice('twin_core', 'Twin Core'),
          choice('archipelago', 'Archipelago')
        ],
        help: 'Controls the broad spatial structure of the galaxy before terrain and wormholes are layered in.'
      },
      {
        path: 'startingDistance',
        label: 'Starting Distance',
        type: 'select',
        options: [
          choice('tight', 'Tight Starts'),
          choice('medium', 'Medium Starts'),
          choice('wide', 'Wide Starts')
        ],
        help: 'How far apart home empires begin from each other.'
      },
      {
        path: 'resourceRichness',
        label: 'Resources',
        type: 'select',
        options: [
          choice('sparse', 'Sparse Resources'),
          choice('standard', 'Standard Resources'),
          choice('abundant', 'Abundant Resources')
        ],
        help: 'Shifts natural resource quality across the map.'
      },
      {
        path: 'wormholes',
        label: 'Wormholes',
        type: 'select',
        options: [
          choice('none', 'No Wormholes'),
          choice('standard', 'Standard Wormholes'),
          choice('dense', 'Dense Wormholes')
        ],
        help: 'How many random wormhole links are seeded into the galaxy.'
      },
      {
        path: 'darkGalaxy',
        label: 'Dark Galaxy',
        type: 'select',
        options: [
          choice('dark_galaxy', 'Dark Galaxy'),
          choice('dark_start', 'Dark Start'),
          choice('disabled', 'Disabled')
        ],
        help: 'Dark Galaxy hides unscanned stars for the whole match. Dark Start hides them only until the room first begins.'
      },
      {
        path: 'gateBuild',
        label: 'Build Warp Gates',
        type: 'select',
        options: [
          choice('disabled', 'No Gate Construction'),
          choice('standard', 'Standard Gates'),
          choice('cheap', 'Cheap Gates')
        ],
        help: 'Controls whether new gates can be built and how expensive they are.'
      },
      {
        path: 'randomGates',
        label: 'Random Gates',
        type: 'select',
        options: [
          choice('none', 'No Random Gates'),
          choice('sparse', 'Sparse Random Gates'),
          choice('standard', 'Standard Random Gates')
        ],
        help: 'Adds pre-built warp gates to a share of neutral stars.'
      }
    ]
  },
  {
    title: 'Diplomacy And Trade',
    fields: [
      {
        path: 'formalAlliances',
        label: 'Formal Alliances',
        type: 'select',
        options: [
          choice(true, 'Enabled'),
          choice(false, 'Disabled')
        ],
        help: 'Allies share scanning, defend each other, and cannot capture allied stars.'
      },
      {
        path: 'allianceBreakDelayHours',
        label: 'Alliance Break Notice',
        type: 'select',
        options: [0, 6, 12, 24].map((value) => choice(value, value === 0 ? 'No Notice' : value + ' Hours')),
        help: 'Delay after declaring war on a former ally before hostilities resume.'
      },
      {
        path: 'tradeScanning',
        label: 'Trade Scanning',
        type: 'select',
        options: [
          choice(false, 'Trade With Any Player'),
          choice(true, 'Require Direct Scan Range')
        ],
        help: 'Credits and tech can only be traded if the target has stars inside your direct scan range.'
      },
      {
        path: 'tradeCost',
        label: 'Trade Cost',
        type: 'select',
        options: [
          choice('scaled_25', '25 Credits Per Tech Level'),
          choice('flat_20', 'Flat 20 Credits'),
          choice('free', 'Free Tech Trades')
        ],
        help: 'Cost paid by the sender when sharing one level of technology.'
      }
    ]
  },
  {
    title: 'Player Settings',
    fields: [
      {
        path: 'startingCash',
        label: 'Starting Cash',
        type: 'select',
        options: [40, 80, 120, 200, 500].map((value) => choice(value, value + ' Credits')),
        help: 'Opening treasury for each empire.'
      },
      {
        path: 'startingHomeworldShips',
        label: 'Homeworld Ships',
        type: 'select',
        options: [16, 24, 36, 48].map((value) => choice(value, value + ' Ships')),
        help: 'Ships placed on each starting homeworld before any carrier is loaded.'
      },
      {
        path: 'startingCarrierShips',
        label: 'Starting Carrier',
        type: 'select',
        options: [0, 8, 12, 16].map((value) => choice(value, value === 0 ? 'No Starting Carrier' : value + ' Ships Loaded')),
        help: 'Initial carrier loadout for each empire.'
      },
      {
        path: 'startingEconomy',
        label: 'Starting Economy',
        type: 'select',
        options: [1, 2, 3, 4, 5, 6].map((value) => choice(value, 'Economy ' + value)),
        help: 'Homeworld economy level.'
      },
      {
        path: 'startingIndustry',
        label: 'Starting Industry',
        type: 'select',
        options: [1, 2, 3, 4, 5, 6].map((value) => choice(value, 'Industry ' + value)),
        help: 'Homeworld industry level.'
      },
      {
        path: 'startingScience',
        label: 'Starting Science',
        type: 'select',
        options: [1, 2, 3, 4, 5, 6].map((value) => choice(value, 'Science ' + value)),
        help: 'Homeworld science level.'
      },
      {
        path: 'developmentCosts.economy',
        label: 'Economy Cost',
        type: 'select',
        options: [
          choice('cheap', 'Cheap Economy'),
          choice('standard', 'Standard Economy'),
          choice('expensive', 'Expensive Economy')
        ],
        help: 'Multiplier applied to economy upgrades.'
      },
      {
        path: 'developmentCosts.industry',
        label: 'Industry Cost',
        type: 'select',
        options: [
          choice('cheap', 'Cheap Industry'),
          choice('standard', 'Standard Industry'),
          choice('expensive', 'Expensive Industry')
        ],
        help: 'Multiplier applied to industry upgrades.'
      },
      {
        path: 'developmentCosts.science',
        label: 'Science Cost',
        type: 'select',
        options: [
          choice('cheap', 'Cheap Science'),
          choice('standard', 'Standard Science'),
          choice('expensive', 'Expensive Science')
        ],
        help: 'Multiplier applied to science upgrades.'
      },
      {
        path: 'carrierCost',
        label: 'Carrier Base Price',
        type: 'select',
        options: [15, 25, 40, 60].map((value) => choice(value, value + ' Credits')),
        help: 'Base cost to commission a new carrier.'
      }
    ]
  },
  {
    title: 'Technology Settings',
    fields: [
      {
        path: 'experimentationEnabled',
        label: 'Experimentation',
        type: 'select',
        options: [
          choice(true, 'Enabled'),
          choice(false, 'Disabled')
        ],
        help: 'Whether experimentation tech can be researched and boosts research output.'
      },
      {
        path: 'terraformingEnabled',
        label: 'Terraforming',
        type: 'select',
        options: [
          choice(true, 'Enabled'),
          choice(false, 'Disabled')
        ],
        help: 'Whether terraforming tech affects natural resources and warp gate discounts.'
      },
      ...TECHS.map((tech) => ({
        path: 'startingTech.' + tech.id,
        label: tech.name + ' Start',
        type: 'select',
        options: [0, 1, 2, 3].map((value) => choice(value, 'Level ' + value)),
        help: 'Starting research level for ' + tech.name + '.'
      })),
      ...TECHS.map((tech) => ({
        path: 'researchCosts.' + tech.id,
        label: tech.name + ' Cost',
        type: 'select',
        options: [
          choice('cheap', 'Cheap Research'),
          choice('standard', 'Standard Research'),
          choice('expensive', 'Expensive Research')
        ],
        help: 'Research cost multiplier for ' + tech.name + '.'
      }))
    ]
  }
];

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function parseBoolean(value, fallback) {
  if (value === true || value === false) {
    return value;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return fallback;
}

function parseInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

export function getGalaxyProfilePreset(profileId) {
  return GALAXY_PROFILE_PRESETS[profileId] || GALAXY_PROFILE_PRESETS.custom;
}

function applyGalaxyProfileOverrides(settings) {
  const preset = getGalaxyProfilePreset(settings.galaxyProfile);
  Object.entries(preset.overrides || {}).forEach(([key, value]) => {
    settings[key] = value;
  });
  return settings;
}

export function normalizeGameSettings(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const settings = deepClone(GAME_SETTINGS_DEFAULTS);
  settings.gameName = String(source.gameName || settings.gameName).trim().slice(0, 48);
  settings.description = String(source.description || settings.description).trim().slice(0, 480);
  settings.playerCount = Math.max(2, Math.min(24, parseInteger(source.playerCount, settings.playerCount)));
  settings.autoStart = ['manual', 'full'].includes(source.autoStart) ? source.autoStart : settings.autoStart;
  settings.startingSpeed = clampTicksPerHour(source.startingSpeed, settings.startingSpeed);
  settings.starsPerPlayer = [6, 9, 12, 18, 24].includes(parseInteger(source.starsPerPlayer, settings.starsPerPlayer)) ? parseInteger(source.starsPerPlayer, settings.starsPerPlayer) : settings.starsPerPlayer;
  settings.galaxyProfile = Object.prototype.hasOwnProperty.call(GALAXY_PROFILE_PRESETS, source.galaxyProfile) ? source.galaxyProfile : settings.galaxyProfile;
  settings.mapArchetype = ['random', 'ring', 'twin_core', 'archipelago'].includes(source.mapArchetype) ? source.mapArchetype : settings.mapArchetype;
  settings.startingDistance = ['tight', 'medium', 'wide'].includes(source.startingDistance) ? source.startingDistance : settings.startingDistance;
  settings.resourceRichness = ['sparse', 'standard', 'abundant'].includes(source.resourceRichness) ? source.resourceRichness : settings.resourceRichness;
  settings.gateBuild = ['disabled', 'standard', 'cheap'].includes(source.gateBuild) ? source.gateBuild : settings.gateBuild;
  settings.randomGates = ['none', 'sparse', 'standard'].includes(source.randomGates) ? source.randomGates : settings.randomGates;
  settings.wormholes = ['none', 'standard', 'dense'].includes(source.wormholes) ? source.wormholes : settings.wormholes;
  settings.darkGalaxy = ['disabled', 'dark_start', 'dark_galaxy'].includes(source.darkGalaxy) ? source.darkGalaxy : settings.darkGalaxy;
  settings.formalAlliances = parseBoolean(source.formalAlliances, settings.formalAlliances);
  settings.allianceBreakDelayHours = [0, 6, 12, 24].includes(parseInteger(source.allianceBreakDelayHours, settings.allianceBreakDelayHours)) ? parseInteger(source.allianceBreakDelayHours, settings.allianceBreakDelayHours) : settings.allianceBreakDelayHours;
  settings.tradeScanning = parseBoolean(source.tradeScanning, settings.tradeScanning);
  settings.tradeCost = ['scaled_25', 'flat_20', 'free'].includes(source.tradeCost) ? source.tradeCost : settings.tradeCost;
  settings.startingCash = [40, 80, 120, 200, 500].includes(parseInteger(source.startingCash, settings.startingCash)) ? parseInteger(source.startingCash, settings.startingCash) : settings.startingCash;
  settings.startingHomeworldShips = [16, 24, 36, 48].includes(parseInteger(source.startingHomeworldShips, settings.startingHomeworldShips)) ? parseInteger(source.startingHomeworldShips, settings.startingHomeworldShips) : settings.startingHomeworldShips;
  settings.startingCarrierShips = [0, 8, 12, 16].includes(parseInteger(source.startingCarrierShips, settings.startingCarrierShips)) ? parseInteger(source.startingCarrierShips, settings.startingCarrierShips) : settings.startingCarrierShips;
  settings.startingEconomy = [1, 2, 3, 4, 5, 6].includes(parseInteger(source.startingEconomy, settings.startingEconomy)) ? parseInteger(source.startingEconomy, settings.startingEconomy) : settings.startingEconomy;
  settings.startingIndustry = [1, 2, 3, 4, 5, 6].includes(parseInteger(source.startingIndustry, settings.startingIndustry)) ? parseInteger(source.startingIndustry, settings.startingIndustry) : settings.startingIndustry;
  settings.startingScience = [1, 2, 3, 4, 5, 6].includes(parseInteger(source.startingScience, settings.startingScience)) ? parseInteger(source.startingScience, settings.startingScience) : settings.startingScience;
  settings.carrierCost = [15, 25, 40, 60].includes(parseInteger(source.carrierCost, settings.carrierCost)) ? parseInteger(source.carrierCost, settings.carrierCost) : settings.carrierCost;
  settings.experimentationEnabled = parseBoolean(source.experimentationEnabled, settings.experimentationEnabled);
  settings.terraformingEnabled = parseBoolean(source.terraformingEnabled, settings.terraformingEnabled);

  const developmentCosts = source.developmentCosts && typeof source.developmentCosts === 'object' ? source.developmentCosts : {};
  const researchCosts = source.researchCosts && typeof source.researchCosts === 'object' ? source.researchCosts : {};
  const startingTech = source.startingTech && typeof source.startingTech === 'object' ? source.startingTech : {};

  ['economy', 'industry', 'science'].forEach((field) => {
    settings.developmentCosts[field] = ['cheap', 'standard', 'expensive'].includes(developmentCosts[field]) ? developmentCosts[field] : settings.developmentCosts[field];
  });

  TECH_IDS.forEach((techId) => {
    const normalizedLevel = [0, 1, 2, 3].includes(parseInteger(startingTech[techId], settings.startingTech[techId]))
      ? parseInteger(startingTech[techId], settings.startingTech[techId])
      : settings.startingTech[techId];
    settings.startingTech[techId] = normalizedLevel;
    settings.researchCosts[techId] = ['cheap', 'standard', 'expensive'].includes(researchCosts[techId])
      ? researchCosts[techId]
      : settings.researchCosts[techId];
  });

  if (!settings.experimentationEnabled) {
    settings.startingTech.experimentation = 0;
  }
  if (!settings.terraformingEnabled) {
    settings.startingTech.terraforming = 0;
  }
  applyGalaxyProfileOverrides(settings);

  if (!settings.formalAlliances) {
    settings.allianceBreakDelayHours = 0;
  }

  return settings;
}

export function estimateStarsForSettings(settings) {
  const normalized = normalizeGameSettings(settings);
  return normalized.playerCount * normalized.starsPerPlayer;
}

export function getStateSettings(state) {
  return normalizeGameSettings(state && state.config && state.config.settings ? state.config.settings : {});
}

export function isTechEnabled(stateOrSettings, techId) {
  const settings = stateOrSettings && stateOrSettings.config ? getStateSettings(stateOrSettings) : normalizeGameSettings(stateOrSettings || {});
  if (techId === 'experimentation') {
    return settings.experimentationEnabled;
  }
  if (techId === 'terraforming') {
    return settings.terraformingEnabled;
  }
  return true;
}
