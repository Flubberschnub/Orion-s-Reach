import math
import time

from .common import clamp, distance_between_stars, hsl_to_hex, make_message, sanitize_whole_number, seeded_random
from .config import (
    DEFAULT_PLAYER_COUNT,
    DISTANCE_SETTING_MULTIPLIERS,
    EMPIRE_NAME_ADJECTIVES,
    EMPIRE_NAME_NOUNS,
    EMPIRES,
    PRODUCTION_CYCLE_HOURS,
    RANDOM_GATE_CHANCES,
    STAR_NAMES,
    STARS_PER_PLAYER,
    TECH_IDS,
    WORMHOLE_DENSITY_MULTIPLIERS,
)
from .content import BULLETIN_TEXT, INITIAL_COMMAND_MESSAGE
from .settings import (
    default_research_focus_for_settings,
    estimate_star_count,
    galaxy_scale_for_players,
    generate_natural_resources,
    is_tech_enabled_in_settings,
    sanitize_game_settings,
    sanitize_player_count,
    settings_for_state,
)


def initialize_relations(state):
    for first in range(len(state['players'])):
        for second in range(len(state['players'])):
            if first == second:
                continue
            state['players'][first]['relations'][second] = 'neutral'
            state['players'][first]['trust'][second] = 0.35 + abs(math.sin((first + 1) * (second + 2))) * 0.2


def create_starting_carriers(state):
    settings = settings_for_state(state)
    starting_ships = settings['startingCarrierShips']
    carriers = []
    if starting_ships <= 0:
        return carriers
    for index, player in enumerate(state['players']):
        carriers.append({
            'id': state['nextCarrierId'],
            'name': player['name'].split(' ')[0] + ' I',
            'ownerId': index,
            'ships': starting_ships,
            'dockedStarId': player['homeStarId'],
            'transit': None,
            'route': [],
            'launchQueued': False,
            'resumeRouteAfterCombat': False,
        })
        state['nextCarrierId'] += 1
        home_star = next((star for star in state['stars'] if star['id'] == player['homeStarId']), None)
        if home_star is not None:
            home_star['ships'] = max(0, home_star['ships'] - starting_ships)
    return carriers


def too_close(stars, x, y, z, min_distance):
    for star in stars:
        distance = math.sqrt((star['x'] - x) ** 2 + (star['y'] - y) ** 2 + (star['z'] - z) ** 2)
        if distance < min_distance:
            return True
    return False


def generate_empire_name(index):
    if index < len(EMPIRES):
        return EMPIRES[index]['name']
    combinations = len(EMPIRE_NAME_ADJECTIVES) * len(EMPIRE_NAME_NOUNS)
    adjective = EMPIRE_NAME_ADJECTIVES[index % len(EMPIRE_NAME_ADJECTIVES)]
    noun = EMPIRE_NAME_NOUNS[(index // len(EMPIRE_NAME_ADJECTIVES)) % len(EMPIRE_NAME_NOUNS)]
    cycle = index // combinations
    return adjective + ' ' + noun + ('' if cycle == 0 else ' ' + str(cycle + 1))


def empire_template_for_index(index):
    if index < len(EMPIRES):
        return dict(EMPIRES[index])
    hue = (index * 137.508) % 360
    return {
        'name': generate_empire_name(index),
        'color': hsl_to_hex(hue, 0.76, 0.66),
        'accent': hsl_to_hex(hue, 0.88, 0.84),
        'temperament': 0.28 + ((index * 37) % 44) / 100.0,
    }


def create_player_record(index, settings):
    empire = empire_template_for_index(index)
    tech = {
        tech_id: settings['startingTech'][tech_id] if is_tech_enabled_in_settings(settings, tech_id) else 0
        for tech_id in TECH_IDS
    }
    return {
        'id': index,
        'name': empire['name'],
        'color': empire['color'],
        'accent': empire['accent'],
        'temperament': empire['temperament'],
        'isHuman': False,
        'credits': settings['startingCash'],
        'tech': tech,
        'researchFocus': default_research_focus_for_settings(settings),
        'queuedResearchFocus': None,
        'researchProgress': 0,
        'defeated': False,
        'trust': {},
        'relations': {},
        'hostilityUntil': {},
        'scanSharing': {},
        'stats': None,
        'homeStarId': None,
    }


def create_star_record(index, x, y, z, rng, settings=None):
    suffix = f" {index - len(STAR_NAMES) + 2}" if index >= len(STAR_NAMES) else ''
    return {
        'id': index,
        'name': STAR_NAMES[index % len(STAR_NAMES)] + suffix,
        'x': x,
        'y': y,
        'z': z,
        'ownerId': None,
        'ships': 0,
        'shipProgress': 0,
        'economy': 0,
        'industry': 0,
        'science': 0,
        'gate': False,
        'homeworld': False,
        'invaderOwnerId': None,
        'invaderShips': 0,
        'naturalResources': generate_natural_resources(rng, settings),
    }


def homeworld_anchor(index, player_count, scale, settings):
    angle = -math.pi / 2 + (math.tau * index / player_count)
    radial_variation = 1 + ((index % 3) - 1) * 0.06
    distance_multiplier = DISTANCE_SETTING_MULTIPLIERS[settings['startingDistance']]
    return {
        'x': math.cos(angle) * 470 * scale * radial_variation * distance_multiplier,
        'z': math.sin(angle) * 320 * scale * radial_variation * distance_multiplier,
    }


def generate_stars(rng, player_count, total_stars=None, settings=None):
    settings = sanitize_game_settings(settings, player_count)
    player_count = settings['playerCount']
    target_stars = max(player_count, sanitize_whole_number(total_stars) or estimate_star_count(player_count, settings['starsPerPlayer']))
    scale = galaxy_scale_for_players(player_count, target_stars)
    width = 1300 * scale
    height = 180 + (scale - 1) * 70
    depth = 1000 * scale
    min_distance = max(88, 120 * math.sqrt(STARS_PER_PLAYER / max(1, settings['starsPerPlayer'])))
    stars = []

    for index in range(player_count):
        anchor = homeworld_anchor(index, player_count, scale, settings)
        stars.append(create_star_record(
            index,
            anchor['x'] + (rng() - 0.5) * 44,
            (rng() - 0.5) * min(56, height * 0.32),
            anchor['z'] + (rng() - 0.5) * 44,
            rng,
            settings,
        ))

    while len(stars) < target_stars:
        while True:
            x = (rng() - 0.5) * width
            y = (rng() - 0.5) * height
            z = (rng() - 0.5) * depth
            if not too_close(stars, x, y, z, min_distance):
                break
        stars.append(create_star_record(len(stars), x, y, z, rng, settings))

    return stars


def find_closest_unclaimed_star(stars, x, z):
    best = None
    best_distance = float('inf')
    for star in stars:
        if star['ownerId'] is not None:
            continue
        dx = star['x'] - x
        dz = star['z'] - z
        distance = dx * dx + dz * dz
        if distance < best_distance:
            best_distance = distance
            best = star
    return best


def assign_homeworlds(state):
    settings = settings_for_state(state)
    for index, player in enumerate(state['players']):
        star = state['stars'][index]
        star['ownerId'] = index
        star['homeworld'] = True
        star['ships'] = settings['startingHomeworldShips']
        star['economy'] = settings['startingEconomy']
        star['industry'] = settings['startingIndustry']
        star['science'] = settings['startingScience']
        star['gate'] = True
        player['homeStarId'] = star['id']


def seed_neutral_stars(state, rng):
    settings = settings_for_state(state)
    gate_chance = RANDOM_GATE_CHANCES[settings['randomGates']]
    for star in state['stars']:
        if star['ownerId'] is not None:
            continue
        star['economy'] = 0
        star['industry'] = 0
        star['science'] = 0
        star['ships'] = 0
        star['gate'] = gate_chance > 0 and rng() < gate_chance


def create_wormholes(rng, stars, player_count, settings=None):
    settings = sanitize_game_settings(settings, player_count)
    density = WORMHOLE_DENSITY_MULTIPLIERS[settings['wormholes']]
    if density <= 0:
        return []
    links = []
    used = set()
    base_links = max(1, int(round(len(stars) / 14.0 + sanitize_player_count(player_count) / 4.0)))
    target_links = int(max(1, round(base_links * density)))
    attempts = 0
    max_attempts = max(80, target_links * 120)
    while len(links) < target_links and attempts < max_attempts:
        attempts += 1
        a = int(math.floor(rng() * len(stars)))
        b = int(math.floor(rng() * len(stars)))
        if a == b or (a, b) in used or (b, a) in used:
            continue
        if distance_between_stars(stars[a], stars[b]) < 180:
            continue
        used.add((a, b))
        links.append({'a': a, 'b': b})
    return links


def create_new_game(seed=None, player_count=DEFAULT_PLAYER_COUNT, start_paused=False, settings=None):
    if seed is None:
        seed = int(time.time() * 1000)
    settings = sanitize_game_settings(settings, player_count)
    player_count = settings['playerCount']
    star_count = estimate_star_count(player_count, settings['starsPerPlayer'])
    rng = seeded_random(seed)
    state = {
        'seed': int(seed),
        'running': True,
        'paused': bool(start_paused),
        'started': not bool(start_paused),
        'speed': settings['startingSpeed'],
        'clockHours': 0,
        'productionCountdown': PRODUCTION_CYCLE_HOURS,
        'messages': [],
        'bulletins': [],
        'mailThreads': [],
        'allianceRequests': [],
        'selection': None,
        'nextCarrierId': 1,
        'nextMailThreadId': 1,
        'nextMailMessageId': 1,
        'nextBulletinId': 1,
        'nextAllianceRequestId': 1,
        'players': [],
        'stars': [],
        'carriers': [],
        'wormholes': [],
        'visibility': {},
        'config': {
            'playerCount': player_count,
            'starCount': star_count,
            'settings': settings,
            'gameName': settings['gameName'],
            'description': settings['description'],
        },
    }
    for index in range(player_count):
        state['players'].append(create_player_record(index, settings))
    initialize_relations(state)
    state['stars'] = generate_stars(rng, player_count, star_count, settings)
    state['config']['starCount'] = len(state['stars'])
    assign_homeworlds(state)
    seed_neutral_stars(state, rng)
    state['wormholes'] = create_wormholes(rng, state['stars'], player_count, settings)
    state['carriers'] = create_starting_carriers(state)
    state['messages'].append(make_message(0, INITIAL_COMMAND_MESSAGE))
    state['bulletins'].append({
        'id': state['nextBulletinId'],
        'hour': 0,
        'text': BULLETIN_TEXT['initialBulletin'],
        'authorId': None,
        'category': 'news',
    })
    state['nextBulletinId'] += 1
    return state
