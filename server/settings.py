import math

from .common import (
    clamp,
    sanitize_bool,
    sanitize_choice,
    sanitize_text,
    sanitize_ticks_per_hour,
    sanitize_whole_number,
)
from .config import (
    DEFAULT_PLAYER_COUNT,
    DEVELOPMENT_COST_MULTIPLIERS,
    DISTANCE_SETTING_MULTIPLIERS,
    MAX_PLAYER_COUNT,
    MIN_PLAYER_COUNT,
    RANDOM_GATE_CHANCES,
    RESEARCH_COST_MULTIPLIERS,
    RESOURCE_RICHNESS_OFFSETS,
    STARS_PER_PLAYER,
    TECH_IDS,
    TRADE_COST_MODES,
    WORMHOLE_DENSITY_MULTIPLIERS,
)


GALAXY_PROFILES = {
    'custom': {
        'label': 'Custom',
        'summary': 'Manual control over the galaxy layout and visibility settings.',
        'overrides': {},
    },
    'bright_empire': {
        'label': 'Bright Empire',
        'summary': 'Open information, clear approaches, and fewer murky hiding places.',
        'overrides': {
            'mapArchetype': 'ring',
            'startingDistance': 'medium',
            'resourceRichness': 'standard',
            'wormholes': 'standard',
            'darkGalaxy': 'disabled',
        },
        'terrainOrder': ['sparse_void', 'warp_current'],
        'terrainCount': 2,
        'terrainRatios': {'sparse_void': 0.18, 'warp_current': 0.16},
    },
    'hunters_void': {
        'label': "Hunter's Void",
        'summary': 'Dark clustered space with murky sectors and dangerous approach corridors.',
        'overrides': {
            'mapArchetype': 'archipelago',
            'startingDistance': 'wide',
            'resourceRichness': 'standard',
            'wormholes': 'standard',
            'darkGalaxy': 'dark_galaxy',
        },
        'terrainOrder': ['nebula', 'warp_current', 'sparse_void'],
        'terrainCount': 3,
        'terrainRatios': {'nebula': 0.28, 'warp_current': 0.18, 'sparse_void': 0.14},
    },
    'iron_corridor': {
        'label': 'Iron Corridor',
        'summary': 'Twin power blocs, fast corridors, and front lines that stay legible.',
        'overrides': {
            'mapArchetype': 'twin_core',
            'startingDistance': 'medium',
            'resourceRichness': 'standard',
            'wormholes': 'standard',
            'darkGalaxy': 'dark_start',
        },
        'terrainOrder': ['warp_current', 'nebula', 'sparse_void'],
        'terrainCount': 3,
        'terrainRatios': {'warp_current': 0.24, 'nebula': 0.18, 'sparse_void': 0.12},
    },
    'shattered_halo': {
        'label': 'Shattered Halo',
        'summary': 'Fragmented outer clusters with delayed contact and sparse outer reaches.',
        'overrides': {
            'mapArchetype': 'archipelago',
            'startingDistance': 'wide',
            'resourceRichness': 'sparse',
            'wormholes': 'none',
            'darkGalaxy': 'dark_start',
        },
        'terrainOrder': ['sparse_void', 'nebula', 'warp_current'],
        'terrainCount': 3,
        'terrainRatios': {'sparse_void': 0.24, 'nebula': 0.2, 'warp_current': 0.12},
    },
}


def galaxy_profile_for_settings(settings):
    profile_id = sanitize_choice((settings or {}).get('galaxyProfile'), GALAXY_PROFILES.keys(), 'custom')
    return GALAXY_PROFILES.get(profile_id, GALAXY_PROFILES['custom'])


def apply_galaxy_profile_overrides(settings):
    profile = galaxy_profile_for_settings(settings)
    for key, value in (profile.get('overrides') or {}).items():
        settings[key] = value
    return settings


def generate_natural_resources(rng, settings=None):
    richness = sanitize_choice((settings or {}).get('resourceRichness'), RESOURCE_RICHNESS_OFFSETS.keys(), 'standard')
    base = 5 + int(math.floor(rng() * 21))
    return int(clamp(base + RESOURCE_RICHNESS_OFFSETS[richness], 1, 30))


def sanitize_player_count(value):
    parsed = sanitize_whole_number(value)
    if parsed <= 0:
        parsed = DEFAULT_PLAYER_COUNT
    return int(clamp(parsed, MIN_PLAYER_COUNT, MAX_PLAYER_COUNT))


def default_game_settings(player_count=DEFAULT_PLAYER_COUNT):
    sanitized_player_count = sanitize_player_count(player_count)
    starting_tech = {tech_id: 1 for tech_id in TECH_IDS}
    research_costs = {tech_id: 'standard' for tech_id in TECH_IDS}
    return {
        'gameName': '',
        'description': '',
        'playerCount': sanitized_player_count,
        'autoStart': 'manual',
        'startingSpeed': 1,
        'starsPerPlayer': STARS_PER_PLAYER,
        'galaxyProfile': 'custom',
        'mapArchetype': 'random',
        'startingDistance': 'medium',
        'resourceRichness': 'standard',
        'gateBuild': 'standard',
        'randomGates': 'none',
        'wormholes': 'standard',
        'darkGalaxy': 'dark_start',
        'formalAlliances': True,
        'allianceBreakDelayHours': 24,
        'tradeScanning': False,
        'tradeCost': 'scaled_25',
        'startingCash': 80,
        'startingHomeworldShips': 24,
        'startingCarrierShips': 8,
        'startingEconomy': 2,
        'startingIndustry': 3,
        'startingScience': 2,
        'developmentCosts': {
            'economy': 'standard',
            'industry': 'standard',
            'science': 'standard',
        },
        'carrierCost': 25,
        'experimentationEnabled': True,
        'terraformingEnabled': True,
        'startingTech': starting_tech,
        'researchCosts': research_costs,
    }


def is_tech_enabled_in_settings(settings, tech_id):
    if tech_id == 'terraforming':
        return bool(settings.get('terraformingEnabled', True))
    if tech_id == 'experimentation':
        return bool(settings.get('experimentationEnabled', True))
    return True


def enabled_tech_ids_for_settings(settings):
    enabled = [tech_id for tech_id in TECH_IDS if is_tech_enabled_in_settings(settings, tech_id)]
    return enabled or ['weapons']


def default_research_focus_for_settings(settings):
    return enabled_tech_ids_for_settings(settings)[0]


def sanitize_game_settings(payload=None, player_count=None):
    raw = payload if isinstance(payload, dict) else {}
    inferred_player_count = sanitize_player_count(raw.get('playerCount', player_count))
    settings = default_game_settings(inferred_player_count)
    settings['gameName'] = sanitize_text(raw.get('gameName'), 48, '')
    settings['description'] = sanitize_text(raw.get('description'), 480, '')
    settings['playerCount'] = inferred_player_count
    settings['autoStart'] = sanitize_choice(raw.get('autoStart'), {'manual', 'full'}, settings['autoStart'])
    settings['startingSpeed'] = sanitize_ticks_per_hour(raw.get('startingSpeed'), settings['startingSpeed'])
    settings['starsPerPlayer'] = int(clamp(sanitize_whole_number(raw.get('starsPerPlayer')) or settings['starsPerPlayer'], 6, 24))
    settings['galaxyProfile'] = sanitize_choice(raw.get('galaxyProfile'), GALAXY_PROFILES.keys(), settings['galaxyProfile'])
    settings['mapArchetype'] = sanitize_choice(raw.get('mapArchetype'), {'random', 'ring', 'twin_core', 'archipelago'}, settings['mapArchetype'])
    settings['startingDistance'] = sanitize_choice(raw.get('startingDistance'), DISTANCE_SETTING_MULTIPLIERS.keys(), settings['startingDistance'])
    settings['resourceRichness'] = sanitize_choice(raw.get('resourceRichness'), RESOURCE_RICHNESS_OFFSETS.keys(), settings['resourceRichness'])
    settings['gateBuild'] = sanitize_choice(raw.get('gateBuild'), {'disabled', 'standard', 'cheap'}, settings['gateBuild'])
    settings['randomGates'] = sanitize_choice(raw.get('randomGates'), RANDOM_GATE_CHANCES.keys(), settings['randomGates'])
    settings['wormholes'] = sanitize_choice(raw.get('wormholes'), WORMHOLE_DENSITY_MULTIPLIERS.keys(), settings['wormholes'])
    settings['darkGalaxy'] = sanitize_choice(raw.get('darkGalaxy'), {'disabled', 'dark_start', 'dark_galaxy'}, settings['darkGalaxy'])
    settings['formalAlliances'] = sanitize_bool(raw.get('formalAlliances'), settings['formalAlliances'])
    settings['allianceBreakDelayHours'] = int(clamp(sanitize_whole_number(raw.get('allianceBreakDelayHours')) or settings['allianceBreakDelayHours'], 0, 72))
    settings['tradeScanning'] = sanitize_bool(raw.get('tradeScanning'), settings['tradeScanning'])
    settings['tradeCost'] = sanitize_choice(raw.get('tradeCost'), TRADE_COST_MODES, settings['tradeCost'])
    settings['startingCash'] = int(clamp(sanitize_whole_number(raw.get('startingCash')) or settings['startingCash'], 0, 5000))
    settings['startingHomeworldShips'] = int(clamp(sanitize_whole_number(raw.get('startingHomeworldShips')) or settings['startingHomeworldShips'], 8, 128))
    settings['startingCarrierShips'] = int(clamp(sanitize_whole_number(raw.get('startingCarrierShips')) or settings['startingCarrierShips'], 0, 32))
    settings['startingEconomy'] = int(clamp(sanitize_whole_number(raw.get('startingEconomy')) or settings['startingEconomy'], 0, 12))
    settings['startingIndustry'] = int(clamp(sanitize_whole_number(raw.get('startingIndustry')) or settings['startingIndustry'], 0, 12))
    settings['startingScience'] = int(clamp(sanitize_whole_number(raw.get('startingScience')) or settings['startingScience'], 0, 12))
    settings['carrierCost'] = int(clamp(sanitize_whole_number(raw.get('carrierCost')) or settings['carrierCost'], 5, 250))
    settings['experimentationEnabled'] = sanitize_bool(raw.get('experimentationEnabled'), settings['experimentationEnabled'])
    settings['terraformingEnabled'] = sanitize_bool(raw.get('terraformingEnabled'), settings['terraformingEnabled'])

    raw_development_costs = raw.get('developmentCosts') if isinstance(raw.get('developmentCosts'), dict) else {}
    for field in ('economy', 'industry', 'science'):
        settings['developmentCosts'][field] = sanitize_choice(raw_development_costs.get(field), DEVELOPMENT_COST_MULTIPLIERS.keys(), settings['developmentCosts'][field])

    raw_starting_tech = raw.get('startingTech') if isinstance(raw.get('startingTech'), dict) else {}
    raw_research_costs = raw.get('researchCosts') if isinstance(raw.get('researchCosts'), dict) else {}
    for tech_id in TECH_IDS:
        settings['startingTech'][tech_id] = int(clamp(sanitize_whole_number(raw_starting_tech.get(tech_id, settings['startingTech'][tech_id])), 0, 10))
        settings['researchCosts'][tech_id] = sanitize_choice(raw_research_costs.get(tech_id), RESEARCH_COST_MULTIPLIERS.keys(), settings['researchCosts'][tech_id])
        if not is_tech_enabled_in_settings(settings, tech_id):
            settings['startingTech'][tech_id] = 0

    apply_galaxy_profile_overrides(settings)
    return settings


def settings_for_state(state):
    return sanitize_game_settings((state.get('config') or {}).get('settings'), len(state.get('players') or []) or DEFAULT_PLAYER_COUNT)


def estimate_star_count(player_count, stars_per_player=STARS_PER_PLAYER):
    return max(sanitize_player_count(player_count), sanitize_player_count(player_count) * int(clamp(sanitize_whole_number(stars_per_player) or STARS_PER_PLAYER, 1, 32)))


def galaxy_scale_for_players(player_count, total_stars=None):
    player_scale = max(1.0, math.sqrt(sanitize_player_count(player_count) / DEFAULT_PLAYER_COUNT))
    if total_stars is None:
        return player_scale
    expected = max(1, estimate_star_count(player_count, STARS_PER_PLAYER))
    density_scale = max(1.0, math.sqrt(max(1, sanitize_whole_number(total_stars)) / expected))
    return player_scale * density_scale
