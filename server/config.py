REAL_MS_PER_GAME_HOUR = 60 * 60 * 1000
PRODUCTION_CYCLE_HOURS = 24
AI_INTERVAL_HOURS = 6
MAX_MESSAGES = 160
MAX_BULLETINS = 180
MAX_MAIL_THREADS = 120
MAX_THREAD_MESSAGES = 80
MAX_BULLETIN_POST_LENGTH = 280
MAX_MAIL_SUBJECT_LENGTH = 72
MAX_MAIL_BODY_LENGTH = 600
MIN_TICKS_PER_HOUR = 1
MAX_TICKS_PER_HOUR = 3600
INTEL_RECON_COST = 30
INTEL_RECON_COOLDOWN_HOURS = 24
INTEL_RECON_RADIUS = 250
INTEL_FOCUS_CHANGE_COOLDOWN_HOURS = PRODUCTION_CYCLE_HOURS
MAX_INTEL_REPORTS = 8
MAX_LAUNCH_ALERTS = 12

TECH_IDS = [
    'weapons',
    'propulsion',
    'scanning',
    'terraforming',
    'experimentation',
    'banking',
    'manufacturing',
]

EMPIRES = [
    {'name': 'Aurora Combine', 'color': '#7cd9ff', 'accent': '#c4f4ff', 'temperament': 0.34},
    {'name': 'Crimson Dominion', 'color': '#ff7f8a', 'accent': '#ffd3d9', 'temperament': 0.72},
    {'name': 'Viridian League', 'color': '#8fe7aa', 'accent': '#dafbe2', 'temperament': 0.44},
    {'name': 'Amber Syndicate', 'color': '#ffc878', 'accent': '#ffe6be', 'temperament': 0.58},
]

STAR_NAMES = [
    'Aegir', 'Alecto', 'Astraeus', 'Brizo', 'Callirrhoe', 'Carina', 'Chione', 'Cetus',
    'Delphin', 'Dione', 'Electra', 'Erebus', 'Euanthe', 'Galatea', 'Halcyon', 'Helios',
    'Hyperion', 'Ianthe', 'Iris', 'Janus', 'Kairos', 'Leucothea', 'Lynx', 'Merope',
    'Nereid', 'Notus', 'Nyx', 'Ocyrhoe', 'Orpheus', 'Pallas', 'Pelagia', 'Pharos',
    'Rhea', 'Selene', 'Sirona', 'Talassa', 'Theia', 'Thule', 'Titan', 'Umbriel',
    'Vela', 'Xanthe', 'Zephyrus',
]

WAYPOINT_ORDER_TYPES = {
    'none',
    'drop_all',
    'collect_all',
    'drop_amount',
    'collect_amount',
    'garrison',
}

DEFAULT_PLAYER_COUNT = 4
MIN_PLAYER_COUNT = 2
MAX_PLAYER_COUNT = 24
STARS_PER_PLAYER = 9
MIN_STAR_COUNT = 36

EMPIRE_NAME_ADJECTIVES = [
    'Aurora', 'Crimson', 'Viridian', 'Amber', 'Azure', 'Obsidian', 'Radiant', 'Ivory',
    'Cinder', 'Celestial', 'Sable', 'Solar', 'Luminous', 'Iron', 'Verdant', 'Storm',
]

EMPIRE_NAME_NOUNS = [
    'Combine', 'Dominion', 'League', 'Syndicate', 'Republic', 'Collective', 'Consortium', 'Dynasty',
    'Enclave', 'Pact', 'Assembly', 'Vanguard', 'Concord', 'Mandate', 'Helix', 'Frontier',
]

DISTANCE_SETTING_MULTIPLIERS = {
    'tight': 0.84,
    'medium': 1.0,
    'wide': 1.18,
}

RESOURCE_RICHNESS_OFFSETS = {
    'sparse': -3,
    'standard': 0,
    'abundant': 3,
}

RANDOM_GATE_CHANCES = {
    'none': 0.0,
    'sparse': 0.06,
    'standard': 0.12,
}

WORMHOLE_DENSITY_MULTIPLIERS = {
    'none': 0.0,
    'standard': 0.35,
    'dense': 0.9,
}

TRADE_COST_MODES = {
    'scaled_25',
    'flat_20',
    'free',
}

DEVELOPMENT_COST_MULTIPLIERS = {
    'cheap': 0.8,
    'standard': 1.0,
    'expensive': 1.25,
}

RESEARCH_COST_MULTIPLIERS = {
    'cheap': 0.75,
    'standard': 1.0,
    'expensive': 1.35,
}

HOST_ONLY_COMMANDS = {'toggle_pause', 'set_speed', 'advance_24', 'new_game'}
