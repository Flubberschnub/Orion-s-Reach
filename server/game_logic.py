import colorsys
import copy
import json
import math
import re
import time
from pathlib import Path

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

def load_bulletin_text():
    shared_path = Path(__file__).resolve().parents[1] / 'shared' / 'bulletin-content.js'
    source = shared_path.read_text(encoding='utf-8')
    match = re.search(r'String\.raw`(.*?)`', source, re.S)
    if not match:
        raise RuntimeError('Unable to load bulletin content from shared/bulletin-content.js')
    return json.loads(match.group(1))


BULLETIN_TEXT = load_bulletin_text()


def format_bulletin_template(template_key, **values):
    template = BULLETIN_TEXT.get('templates', {}).get(template_key, '')
    for key, value in values.items():
        template = template.replace('{' + key + '}', str(value))
    return template


class CommandError(Exception):
    pass


def clamp(value, minimum, maximum):
    return max(minimum, min(maximum, value))


def sanitize_text(value, maximum_length, default=''):
    value = (value or '').strip()
    return value[:maximum_length] if value else default


def sanitize_choice(value, valid_values, default):
    return value if value in valid_values else default


def sanitize_bool(value, default=False):
    if isinstance(value, bool):
        return value
    if value in {1, '1', 'true', 'True', 'yes', 'on'}:
        return True
    if value in {0, '0', 'false', 'False', 'no', 'off'}:
        return False
    return default


def sanitize_whole_number(value):
    try:
        parsed = int(math.floor(float(value)))
    except (TypeError, ValueError):
        return 0
    return max(0, parsed)


def sanitize_ticks_per_hour(value, default=1):
    requested = sanitize_whole_number(value) or default
    return int(clamp(requested, MIN_TICKS_PER_HOUR, MAX_TICKS_PER_HOUR))


def sanitize_research_progress(value):
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return 0
    return max(0, parsed)


def title_case(text):
    return text[:1].upper() + text[1:] if text else ''


def distance_between_stars(a, b):
    return math.sqrt(
        (a['x'] - b['x']) * (a['x'] - b['x']) +
        (a['y'] - b['y']) * (a['y'] - b['y']) +
        (a['z'] - b['z']) * (a['z'] - b['z'])
    )


def distance_to_point(a, point):
    return math.sqrt(
        (a['x'] - point['x']) * (a['x'] - point['x']) +
        (a['y'] - point['y']) * (a['y'] - point['y']) +
        (a['z'] - point['z']) * (a['z'] - point['z'])
    )


def lerp(a, b, ratio):
    return a + (b - a) * ratio


def seeded_random(seed):
    value = int(seed) % 2147483647
    if value <= 0:
        value += 2147483646

    def rng():
        nonlocal value
        value = value * 16807 % 2147483647
        return (value - 1) / 2147483646

    return rng


def random_from_state(state):
    value = math.sin(state['clockHours'] * 12.9898 + state['seed'] * 0.0001) * 43758.5453
    return value - math.floor(value)


def sanitize_natural_resources(value, seed, star):
    try:
        parsed = float(value)
        if math.isfinite(parsed) and parsed >= 0:
            return int(math.floor(parsed))
    except (TypeError, ValueError):
        pass
    hash_value = abs(math.sin((seed or 1) * 0.001 + star['id'] * 12.9898 + star['x'] * 0.01 + star['z'] * 0.01)) * 43758.5453
    return 5 + int(math.floor((hash_value - math.floor(hash_value)) * 21))


def make_message(hour, text):
    return {'hour': hour, 'text': text}


def push_message(state, text):
    state['messages'].insert(0, make_message(state['clockHours'], text))
    del state['messages'][MAX_MESSAGES:]


def make_bulletin(state, text, author_id=None, category='news'):
    entry = {
        'id': state.get('nextBulletinId', 1),
        'hour': state['clockHours'],
        'text': text,
        'authorId': author_id,
        'category': category,
    }
    state['nextBulletinId'] = entry['id'] + 1
    return entry


def push_bulletin(state, text, author_id=None, category='news'):
    state.setdefault('bulletins', []).insert(0, make_bulletin(state, text, author_id, category))
    del state['bulletins'][MAX_BULLETINS:]


def cycle_bulletin_text(state):
    cycle_index = max(0, state['clockHours'] // PRODUCTION_CYCLE_HOURS)
    lines = BULLETIN_TEXT.get('cycleLines', [])
    if not lines:
        return ''
    return lines[(cycle_index + abs(int(state.get('seed', 0)))) % len(lines)]


def make_mail_message(state, author_id, text):
    entry = {
        'id': state.get('nextMailMessageId', 1),
        'authorId': author_id,
        'hour': state['clockHours'],
        'text': text,
    }
    state['nextMailMessageId'] = entry['id'] + 1
    return entry


def normalize_scan_sharing_config(config):
    if isinstance(config, dict) and config.get('mode') == 'all':
        return {'mode': 'all', 'starIds': []}
    raw_star_ids = config.get('starIds') if isinstance(config, dict) else config if isinstance(config, list) else []
    star_ids = []
    seen = set()
    for star_id in raw_star_ids or []:
        try:
            normalized = int(star_id)
        except (TypeError, ValueError):
            continue
        if normalized in seen:
            continue
        seen.add(normalized)
        star_ids.append(normalized)
    return {'mode': 'custom', 'starIds': star_ids}


def get_scan_sharing_config(player, target_id):
    sharing = player.setdefault('scanSharing', {})
    raw = sharing.get(target_id, sharing.get(str(target_id)))
    return normalize_scan_sharing_config(raw or {'mode': 'custom', 'starIds': []})


def apply_scan_sharing_config(player, target_id, config):
    normalized = normalize_scan_sharing_config(config)
    player.setdefault('scanSharing', {})[target_id] = normalized
    return normalized


def shared_scan_star_ids(state, owner_id, viewer_id):
    owner = get_player(state, owner_id)
    if not owner:
        return []
    config = get_scan_sharing_config(owner, viewer_id)
    owned_ids = {star['id'] for star in owned_stars_for(state, owner_id)}
    if config['mode'] == 'all':
        return sorted(owned_ids)
    return [star_id for star_id in config['starIds'] if star_id in owned_ids]


def update_scan_sharing(state, actor_id, target_id, mode='custom', star_ids=None, announce=True):
    if actor_id == target_id:
        raise CommandError('Scanning data can only be shared with another empire.')
    actor = get_player(state, actor_id)
    target = get_player(state, target_id)
    if not actor or not target:
        raise CommandError('Unknown empire.')
    if mode == 'all':
        config = {'mode': 'all', 'starIds': []}
    else:
        owned_ids = {star['id'] for star in owned_stars_for(state, actor_id)}
        filtered = []
        seen = set()
        for star_id in star_ids or []:
            try:
                normalized = int(star_id)
            except (TypeError, ValueError):
                continue
            if normalized not in owned_ids or normalized in seen:
                continue
            seen.add(normalized)
            filtered.append(normalized)
        config = {'mode': 'custom', 'starIds': filtered}
    apply_scan_sharing_config(actor, target_id, config)
    if announce:
        description = 'all scanners' if config['mode'] == 'all' else (str(len(config['starIds'])) + ' scanner' + ('' if len(config['starIds']) == 1 else 's'))
        push_message(state, actor['name'] + ' updated shared scanning for ' + target['name'] + ' (' + description + ').')
    return config


def clear_scan_sharing_between(state, first_id, second_id):
    first = get_player(state, first_id)
    second = get_player(state, second_id)
    if first:
        first.setdefault('scanSharing', {}).pop(second_id, None)
        first['scanSharing'].pop(str(second_id), None)
    if second:
        second.setdefault('scanSharing', {}).pop(first_id, None)
        second['scanSharing'].pop(str(first_id), None)


def grant_default_alliance_scan_sharing(state, first_id, second_id):
    update_scan_sharing(state, first_id, second_id, mode='all', announce=False)
    update_scan_sharing(state, second_id, first_id, mode='all', announce=False)


def get_mail_thread(state, thread_id):
    for thread in state.get('mailThreads', []):
        if thread['id'] == thread_id:
            return thread
    return None


def get_alliance_request(state, request_id):
    for request in state.get('allianceRequests', []):
        if request['id'] == request_id:
            return request
    return None


def find_pending_alliance_request(state, first_id, second_id):
    for request in state.get('allianceRequests', []):
        if request.get('status') != 'pending':
            continue
        if request['fromId'] == first_id and request['toId'] == second_id:
            return request
    return None


def clear_alliance_requests_between(state, first_id, second_id):
    state['allianceRequests'] = [
        request for request in state.get('allianceRequests', [])
        if {request['fromId'], request['toId']} != {first_id, second_id}
    ]


def create_mail_thread(state, actor_id, participant_ids, subject, body):
    participants = []
    seen = {actor_id}
    for participant_id in participant_ids or []:
        try:
            normalized = int(participant_id)
        except (TypeError, ValueError):
            continue
        if normalized == actor_id or normalized in seen or normalized < 0 or normalized >= len(state['players']):
            continue
        seen.add(normalized)
        participants.append(normalized)
    if not participants:
        raise CommandError('Choose at least one other empire for the thread.')
    subject_value = sanitize_text(subject, MAX_MAIL_SUBJECT_LENGTH, '') or 'Open channel'
    body_value = sanitize_text(body, MAX_MAIL_BODY_LENGTH, '')
    if not body_value:
        raise CommandError('Mail body cannot be empty.')
    thread = {
        'id': state.get('nextMailThreadId', 1),
        'participantIds': [actor_id] + participants,
        'subject': subject_value,
        'createdHour': state['clockHours'],
        'updatedHour': state['clockHours'],
        'messages': [make_mail_message(state, actor_id, body_value)],
    }
    state['nextMailThreadId'] = thread['id'] + 1
    state.setdefault('mailThreads', []).insert(0, thread)
    del state['mailThreads'][MAX_MAIL_THREADS:]
    return thread


def reply_mail_thread(state, actor_id, thread_id, body):
    thread = get_mail_thread(state, thread_id)
    if not thread or actor_id not in thread['participantIds']:
        raise CommandError('Mail thread is unavailable.')
    body_value = sanitize_text(body, MAX_MAIL_BODY_LENGTH, '')
    if not body_value:
        raise CommandError('Mail body cannot be empty.')
    thread['messages'].append(make_mail_message(state, actor_id, body_value))
    del thread['messages'][:-MAX_THREAD_MESSAGES]
    thread['updatedHour'] = state['clockHours']
    state['mailThreads'].sort(key=lambda entry: (entry.get('updatedHour', 0), entry.get('id', 0)), reverse=True)
    return thread


def post_bulletin(state, actor_id, text):
    body = sanitize_text(text, MAX_BULLETIN_POST_LENGTH, '')
    if not body:
        raise CommandError('Bulletin post cannot be empty.')
    push_bulletin(state, body, actor_id, 'player')


def default_waypoint_order():
    return {'type': 'none', 'amount': 0}


def normalize_waypoint_order(order):
    normalized = order or default_waypoint_order()
    order_type = normalized.get('type') or 'none'
    if order_type not in WAYPOINT_ORDER_TYPES:
        order_type = 'none'
    return {'type': order_type, 'amount': sanitize_whole_number(normalized.get('amount', 0))}


def create_waypoint(star_id, order):
    return {'starId': int(star_id), 'order': normalize_waypoint_order(order)}


def get_waypoint_star_id(waypoint):
    if isinstance(waypoint, int):
        return waypoint
    return int(waypoint['starId'])


def get_waypoint_order(waypoint):
    if isinstance(waypoint, dict) and 'order' in waypoint:
        return normalize_waypoint_order(waypoint['order'])
    return normalize_waypoint_order(waypoint)


def normalize_route(route):
    normalized = []
    for waypoint in route or []:
        if isinstance(waypoint, int):
            normalized.append(create_waypoint(waypoint, default_waypoint_order()))
        elif isinstance(waypoint, dict) and 'starId' in waypoint:
            normalized.append(create_waypoint(int(waypoint['starId']), waypoint.get('order')))
    return normalized


def is_valid_tech_id(tech_id):
    return tech_id in TECH_IDS


def research_cost(state, tech_id, level):
    base_cost = 24 + level * 18
    settings = settings_for_state(state)
    multiplier_key = settings['researchCosts'].get(tech_id, 'standard')
    return max(1, int(math.ceil(base_cost * RESEARCH_COST_MULTIPLIERS[multiplier_key])))


def scanning_range(player):
    return 170 + player['tech']['scanning'] * 55


def hyperspace_range(player):
    return 170 + player['tech']['propulsion'] * 70


def terraforming_gate_discount(state, player):
    if not player or 'tech' not in player or not settings_for_state(state)['terraformingEnabled']:
        return 1
    return clamp(1 - max(0, player['tech']['terraforming'] - 1) * 0.06, 0.5, 1)


def natural_resources_value(star):
    return sanitize_natural_resources(star.get('naturalResources'), 0, star)


def effective_natural_resources(state, star, player):
    terraforming_enabled = settings_for_state(state)['terraformingEnabled']
    terraforming_level = max(0, player['tech']['terraforming']) if terraforming_enabled and player and 'tech' in player else 0
    return terraforming_level * 5 + natural_resources_value(star)


def resource_cost_multiplier(state, star, player):
    return clamp(1.3 - effective_natural_resources(state, star, player) * 0.02, 0.45, 1.15)


def upgrade_cost(state, star, field, player):
    settings = settings_for_state(state)
    base_cost = (22 if field == 'industry' else 18 if field == 'science' else 16) + star[field] * 10
    development_mode = settings['developmentCosts'].get(field, 'standard')
    total_multiplier = resource_cost_multiplier(state, star, player) * DEVELOPMENT_COST_MULTIPLIERS[development_mode]
    return max(5, int(math.ceil(base_cost * total_multiplier)))


def gate_cost(state, player):
    settings = settings_for_state(state)
    base_cost = 75
    if settings['gateBuild'] == 'cheap':
        base_cost = int(math.ceil(base_cost * 0.5))
    return max(25, int(math.ceil(base_cost * terraforming_gate_discount(state, player))))


def carrier_cost(state):
    return settings_for_state(state)['carrierCost']


def get_player(state, player_id):
    return state['players'][player_id]


def get_star(state, star_id):
    for star in state['stars']:
        if star['id'] == star_id:
            return star
    return None


def get_carrier(state, carrier_id):
    for carrier in state['carriers']:
        if carrier['id'] == carrier_id:
            return carrier
    return None


def owned_stars_for(state, owner_id):
    return [star for star in state['stars'] if star['ownerId'] == owner_id]


def carriers_for_owner(state, owner_id):
    return [carrier for carrier in state['carriers'] if carrier['ownerId'] == owner_id]


def docked_carriers_at_star(state, star_id, owner_id=None):
    return [carrier for carrier in state['carriers'] if carrier['dockedStarId'] == star_id and (owner_id is None or carrier['ownerId'] == owner_id)]


def docked_carrier_ships_at_star(state, star_id, owner_id=None):
    return sum(carrier['ships'] for carrier in docked_carriers_at_star(state, star_id, owner_id))


def count_carriers_docked_at(state, star_id, owner_id):
    return len(docked_carriers_at_star(state, star_id, owner_id))


def total_defending_ships_at_star(state, star):
    if star['ownerId'] is None:
        return star['ships']
    return star['ships'] + docked_carrier_ships_at_star(state, star['id'], star['ownerId'])


def compute_player_stats(state, player_id):
    stars = owned_stars_for(state, player_id)
    carriers = carriers_for_owner(state, player_id)
    ships = 0
    economy = 0
    industry = 0
    science = 0
    for star in stars:
        ships += star['ships']
        economy += star['economy']
        industry += star['industry']
        science += star['science']
    for carrier in carriers:
        ships += carrier['ships']
    return {'stars': len(stars), 'carriers': len(carriers), 'ships': ships, 'economy': economy, 'industry': industry, 'science': science}


def compute_power(state, player_id):
    player = get_player(state, player_id)
    stats = player.get('stats') or compute_player_stats(state, player_id)
    tech_power = sum(player['tech'][tech_id] for tech_id in TECH_IDS)
    return int(round(stats['ships'] + stats['industry'] * 4 + stats['economy'] * 2 + tech_power * 8))


def has_match_started(state):
    return bool(state and (state.get('started') or state.get('clockHours', 0) > 0 or not state.get('paused', False)))


def is_dark_galaxy_active(state):
    mode = settings_for_state(state)['darkGalaxy']
    if mode == 'dark_galaxy':
        return True
    if mode == 'dark_start':
        return not has_match_started(state)
    return False


def reveal_visible_stars(state, point, range_limit, visible, queue):
    for star in state['stars']:
        if visible.get(star['id']) or distance_to_point(star, point) > range_limit:
            continue
        visible[star['id']] = True
        queue.append(star['id'])


def compute_visibility_data(state, player_id):
    player = get_player(state, player_id)
    if not player:
        return {'visible': {}, 'scanSources': []}

    range_limit = scanning_range(player)
    visible = {}
    scan_sources = []
    relay_expanded = set()
    wormhole_neighbors = {}
    queue = []

    for link in state['wormholes']:
        wormhole_neighbors.setdefault(link['a'], []).append(link['b'])
        wormhole_neighbors.setdefault(link['b'], []).append(link['a'])

    def add_star_scan_source(star_id):
        if star_id in relay_expanded:
            return
        star = get_star(state, star_id)
        if not star:
            return
        relay_expanded.add(star_id)
        scan_sources.append({'x': star['x'], 'y': star['y'], 'z': star['z']})
        reveal_visible_stars(state, star, range_limit, visible, queue)

    def add_point_scan_source(point):
        scan_sources.append({'x': point['x'], 'y': point['y'], 'z': point['z']})
        reveal_visible_stars(state, point, range_limit, visible, queue)

    for star in owned_stars_for(state, player_id):
        add_star_scan_source(star['id'])
    for carrier in carriers_for_owner(state, player_id):
        add_point_scan_source(carrier_world_position(state, carrier))

    for owner_id in range(len(state['players'])):
        if owner_id == player_id:
            continue
        for shared_star_id in shared_scan_star_ids(state, owner_id, player_id):
            add_star_scan_source(shared_star_id)

    queue_index = 0
    while queue_index < len(queue):
        star_id = queue[queue_index]
        queue_index += 1
        for neighbor_id in wormhole_neighbors.get(star_id, []):
            add_star_scan_source(neighbor_id)

    return {'visible': visible, 'scanSources': scan_sources}


def is_carrier_visible_to_player(state, carrier, player_id, visibility_data=None):
    if not carrier:
        return False
    if carrier['ownerId'] == player_id:
        return True
    player = get_player(state, player_id)
    if not player:
        return False
    data = visibility_data or compute_visibility_data(state, player_id)
    point = carrier_world_position(state, carrier)
    range_limit = scanning_range(player)
    for source in data['scanSources']:
        if distance_to_point(source, point) <= range_limit:
            return True
    return False


def is_wormhole_link(state, from_id, to_id):
    return any((link['a'] == from_id and link['b'] == to_id) or (link['b'] == from_id and link['a'] == to_id) for link in state['wormholes'])


def travel_hours(state, owner_id, from_id, to_id):
    from_star = get_star(state, from_id)
    to_star = get_star(state, to_id)
    if is_wormhole_link(state, from_id, to_id):
        return 1
    speed = 26
    if from_star['gate'] and to_star['gate']:
        speed = (26 + get_player(state, owner_id)['tech']['propulsion'] * 8) * 2.6
    return max(1, int(math.ceil(distance_between_stars(from_star, to_star) / speed)))


def can_travel_direct(state, owner_id, from_id, to_id):
    if from_id == to_id:
        return False
    if is_wormhole_link(state, from_id, to_id):
        return True
    return distance_between_stars(get_star(state, from_id), get_star(state, to_id)) <= hyperspace_range(get_player(state, owner_id))


def carrier_world_position(state, carrier):
    if carrier['transit']:
        from_star = get_star(state, carrier['transit']['fromStarId'])
        to_star = get_star(state, carrier['transit']['toStarId'])
        ratio = 1 - carrier['transit']['hoursRemaining'] / carrier['transit']['totalHours']
        return {'x': lerp(from_star['x'], to_star['x'], ratio), 'y': lerp(from_star['y'], to_star['y'], ratio) + 12, 'z': lerp(from_star['z'], to_star['z'], ratio)}
    star = get_star(state, carrier['dockedStarId'])
    offset = carrier['id'] % 5 * 7
    return {'x': star['x'] + offset, 'y': star['y'] + 16 + carrier['id'] % 3 * 4, 'z': star['z'] - offset}


def are_allied(state, first_id, second_id):
    return first_id is not None and second_id is not None and get_player(state, first_id)['relations'][second_id] == 'alliance'


def is_hostile(state, first_id, second_id):
    if second_id is None:
        return True
    return get_player(state, first_id)['relations'][second_id] == 'war'


def can_upgrade_star(player, star, field):
    return star['ownerId'] == player['id']


def create_starting_carriers(state):
    settings = settings_for_state(state)
    starting_ships = settings['startingCarrierShips']
    carriers = []
    if starting_ships <= 0:
        return carriers
    for index, player in enumerate(state['players']):
        carriers.append({'id': state['nextCarrierId'], 'name': player['name'].split(' ')[0] + ' I', 'ownerId': index, 'ships': starting_ships, 'dockedStarId': player['homeStarId'], 'transit': None, 'route': [], 'launchQueued': False, 'resumeRouteAfterCombat': False})
        state['nextCarrierId'] += 1
        home_star = get_star(state, player['homeStarId'])
        home_star['ships'] = max(0, home_star['ships'] - starting_ships)
    return carriers


def initialize_relations(state):
    for first in range(len(state['players'])):
        for second in range(len(state['players'])):
            if first == second:
                continue
            state['players'][first]['relations'][second] = 'neutral'
            state['players'][first]['trust'][second] = 0.35 + abs(math.sin((first + 1) * (second + 2))) * 0.2


def too_close(stars, x, y, z, min_distance):
    for star in stars:
        distance = math.sqrt((star['x'] - x) ** 2 + (star['y'] - y) ** 2 + (star['z'] - z) ** 2)
        if distance < min_distance:
            return True
    return False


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


def hsl_to_hex(hue, saturation, lightness):
    red, green, blue = colorsys.hls_to_rgb((hue % 360) / 360.0, lightness, saturation)
    return '#%02x%02x%02x' % (int(red * 255), int(green * 255), int(blue * 255))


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
    return {
        'id': index,
        'name': STAR_NAMES[index % len(STAR_NAMES)] + (f" {index - len(STAR_NAMES) + 2}" if index >= len(STAR_NAMES) else ''),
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
    push_message(state, 'Command uplink active. Expand quickly, upgrade with intent, and keep your carriers moving.')
    push_bulletin(state, BULLETIN_TEXT['initialBulletin'], None, 'news')
    return state


def hostility_until(state, first_id, second_id):
    if first_id is None or second_id is None:
        return 0
    return int(get_player(state, first_id).get('hostilityUntil', {}).get(second_id, 0) or 0)


def hostility_notice_remaining(state, first_id, second_id):
    return max(0, hostility_until(state, first_id, second_id) - state['clockHours'])


def hostilities_live(state, first_id, second_id):
    if second_id is None:
        return True
    if are_allied(state, first_id, second_id):
        return False
    return hostility_notice_remaining(state, first_id, second_id) <= 0


def can_attack_player(state, first_id, second_id):
    if second_id is None:
        return True
    return not are_allied(state, first_id, second_id) and hostilities_live(state, first_id, second_id)


def can_trade_with_player(state, actor_id, target_id):
    settings = settings_for_state(state)
    if not settings['tradeScanning']:
        return True
    actor = get_player(state, actor_id)
    target_stars = owned_stars_for(state, target_id)
    if not target_stars:
        return False
    range_limit = scanning_range(actor)
    for owned_star in owned_stars_for(state, actor_id):
        for target_star in target_stars:
            if distance_between_stars(owned_star, target_star) <= range_limit:
                return True
    for carrier in carriers_for_owner(state, actor_id):
        point = carrier_world_position(state, carrier)
        for target_star in target_stars:
            if distance_to_point(target_star, point) <= range_limit:
                return True
    return False


def tech_share_cost(state, actor, other, tech_id):
    trade_mode = settings_for_state(state)['tradeCost']
    if trade_mode == 'free':
        return 0
    if trade_mode == 'flat_20':
        return 20
    return max(25, (other['tech'][tech_id] + 1) * 25)


def set_player_control(state, player_id, is_human):
    state['players'][player_id]['isHuman'] = bool(is_human)


def adjust_trust(state, first_id, second_id, delta):
    first_player = get_player(state, first_id)
    second_player = get_player(state, second_id)
    first_player['trust'][second_id] = clamp(first_player['trust'][second_id] + delta, 0, 1)
    second_player['trust'][first_id] = clamp(second_player['trust'][first_id] + delta * 0.72, 0, 1)


def set_symmetric_relation(state, first_id, second_id, relation):
    settings = settings_for_state(state)
    first_player = state['players'][first_id]
    second_player = state['players'][second_id]
    previous_relation = first_player['relations'].get(second_id, 'neutral')
    if relation == 'alliance' and not settings['formalAlliances']:
        raise CommandError('Formal alliances are disabled in this room.')
    first_player['relations'][second_id] = relation
    second_player['relations'][first_id] = relation
    clear_alliance_requests_between(state, first_id, second_id)
    if relation == 'alliance':
        grant_default_alliance_scan_sharing(state, first_id, second_id)
    if relation == 'war':
        clear_scan_sharing_between(state, first_id, second_id)
    if relation == 'war' and previous_relation == 'alliance' and settings['allianceBreakDelayHours'] > 0:
        war_hour = state['clockHours'] + settings['allianceBreakDelayHours']
        first_player['hostilityUntil'][second_id] = war_hour
        second_player['hostilityUntil'][first_id] = war_hour
        text = format_bulletin_template('warDeclaredDelayed', firstPlayer=first_player['name'], secondPlayer=second_player['name'], hours=settings['allianceBreakDelayHours'])
        push_message(state, text)
        push_bulletin(state, text, None, 'news')
    else:
        first_player.setdefault('hostilityUntil', {}).pop(second_id, None)
        second_player.setdefault('hostilityUntil', {}).pop(first_id, None)
        text = format_bulletin_template('warDeclaredImmediate', firstPlayer=first_player['name'], secondPlayer=second_player['name']) if relation == 'war' else first_player['name'] + ' and ' + second_player['name'] + ' are now in ' + relation + '.'
        push_message(state, text)
        if relation == 'war':
            push_bulletin(state, text, None, 'news')
    adjust_trust(state, first_id, second_id, 0.1 if relation == 'alliance' else -0.1 if relation == 'war' else 0.04)


def claim_neutral_star(state, star, owner_id):
    if star['ownerId'] is not None:
        return
    star['ownerId'] = owner_id
    star['shipProgress'] = 0
    push_message(state, get_player(state, owner_id)['name'] + ' claimed ' + star['name'] + '.')


def carrier_roman_suffix(state, owner_id):
    count = len([carrier for carrier in state['carriers'] if carrier['ownerId'] == owner_id]) + 1
    romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
    return romans[min(len(romans) - 1, count - 1)]


def create_carrier_at_star(state, owner_id, star_id):
    carrier = {'id': state['nextCarrierId'], 'name': state['players'][owner_id]['name'].split(' ')[0] + ' ' + carrier_roman_suffix(state, owner_id), 'ownerId': owner_id, 'ships': 0, 'dockedStarId': star_id, 'transit': None, 'route': [], 'launchQueued': False, 'resumeRouteAfterCombat': False}
    state['nextCarrierId'] += 1
    state['carriers'].append(carrier)
    return carrier


def destroy_carrier(state, carrier_id, message=None):
    for index, carrier in enumerate(state['carriers']):
        if carrier['id'] != carrier_id:
            continue
        del state['carriers'][index]
        if message:
            push_message(state, message)
        return


def update_player_stats(state):
    for player in state['players']:
        player['stats'] = compute_player_stats(state, player['id'])


def queue_carrier_launch(state, carrier):
    if not carrier or carrier['dockedStarId'] is None or not carrier['route']:
        raise CommandError('Carrier needs a queued route to launch.')
    origin_id = carrier['dockedStarId']
    destination_id = get_waypoint_star_id(carrier['route'][0])
    if not can_travel_direct(state, carrier['ownerId'], origin_id, destination_id):
        raise CommandError('Destination is outside propulsion range.')
    if carrier.get('launchQueued'):
        return
    carrier['launchQueued'] = True
    carrier['resumeRouteAfterCombat'] = False
    push_message(state, carrier['name'] + ' launch queued for ' + get_star(state, destination_id)['name'] + '.')


def launch_carrier_if_possible(state, carrier):
    if not carrier or carrier['dockedStarId'] is None or not carrier['route']:
        raise CommandError('Carrier needs a queued route to launch.')
    origin_id = carrier['dockedStarId']
    waypoint = carrier['route'][0]
    destination_id = get_waypoint_star_id(waypoint)
    if not can_travel_direct(state, carrier['ownerId'], origin_id, destination_id):
        carrier['launchQueued'] = False
        raise CommandError('Destination is outside propulsion range.')
    carrier['route'].pop(0)
    eta = travel_hours(state, carrier['ownerId'], origin_id, destination_id)
    carrier['transit'] = {'fromStarId': origin_id, 'toStarId': destination_id, 'totalHours': eta, 'hoursRemaining': eta, 'order': get_waypoint_order(waypoint), 'finalTickDistance': distance_between_stars(get_star(state, origin_id), get_star(state, destination_id)) / eta}
    carrier['dockedStarId'] = None
    carrier['launchQueued'] = False
    carrier['resumeRouteAfterCombat'] = False
    push_message(state, carrier['name'] + ' launched for ' + get_star(state, destination_id)['name'] + '.')


def upgrade_selected_star(state, actor_id, star_id, field):
    star = get_star(state, star_id)
    player = get_player(state, actor_id)
    if not star or field not in {'economy', 'industry', 'science'}:
        raise CommandError('Invalid upgrade target.')
    cost = upgrade_cost(state, star, field, player)
    if not can_upgrade_star(player, star, field):
        raise CommandError('You can only upgrade stars you own.')
    if player['credits'] < cost:
        raise CommandError('Insufficient credits.')
    player['credits'] -= cost
    star[field] += 1
    push_message(state, star['name'] + ' upgraded ' + title_case(field) + ' to ' + str(star[field]) + '.')


def batch_upgrade_empire(state, actor_id, field, budget):
    player = get_player(state, actor_id)
    stars = owned_stars_for(state, actor_id)
    if not stars:
        raise CommandError('You do not control any stars.')
    spend_cap = max(0, min(player['credits'], sanitize_whole_number(budget)))
    if spend_cap <= 0:
        raise CommandError('Enter a batch-upgrade budget above zero.')
    spent = 0
    purchased = 0
    touched = set()
    while True:
        best_star = None
        best_cost = float('inf')
        for star in stars:
            if not can_upgrade_star(player, star, field):
                continue
            cost = upgrade_cost(state, star, field, player)
            if best_star is None or cost < best_cost or (cost == best_cost and star['name'] < best_star['name']):
                best_star = star
                best_cost = cost
        if best_star is None or spent + best_cost > spend_cap or player['credits'] < best_cost:
            break
        player['credits'] -= best_cost
        spent += best_cost
        purchased += 1
        best_star[field] += 1
        touched.add(best_star['id'])
    if purchased <= 0:
        raise CommandError('No ' + field + ' upgrades fit within that budget.')
    star_count = len(touched)
    push_message(state, 'Empire batch upgraded ' + title_case(field) + ' by ' + str(purchased) + ' for ' + str(spent) + ' credits across ' + str(star_count) + ' star' + ('' if star_count == 1 else 's') + '.')


def build_gate(state, actor_id, star_id):
    star = get_star(state, star_id)
    player = get_player(state, actor_id)
    if not star or star['ownerId'] != actor_id or star['gate']:
        raise CommandError('Warp gates can only be built on your own ungated stars.')
    settings = settings_for_state(state)
    if settings['gateBuild'] == 'disabled':
        raise CommandError('Warp gate construction is disabled in this room.')
    cost = gate_cost(state, player)
    if player['credits'] < cost:
        raise CommandError('You need more credits for a warp gate.')
    player['credits'] -= cost
    star['gate'] = True
    push_message(state, 'Warp gate completed at ' + star['name'] + '.')


def build_carrier(state, actor_id, star_id):
    star = get_star(state, star_id)
    player = get_player(state, actor_id)
    if not star or star['ownerId'] != actor_id:
        raise CommandError('Carriers can only be commissioned at your own stars.')
    carrier_price = carrier_cost(state)
    if player['credits'] < carrier_price:
        raise CommandError('You need more credits to commission a carrier.')
    player['credits'] -= carrier_price
    create_carrier_at_star(state, actor_id, star_id)


def transfer_ships(state, actor_id, carrier_id, amount):
    carrier = get_carrier(state, carrier_id)
    if not carrier or carrier['ownerId'] != actor_id or carrier['dockedStarId'] is None:
        raise CommandError('Carrier must be docked at one of your stars.')
    star = get_star(state, carrier['dockedStarId'])
    if not star or star['ownerId'] != actor_id:
        raise CommandError('Carrier must be docked at one of your stars.')
    amount = int(amount)
    if amount > 0:
        moved = min(amount, max(0, star['ships']))
        star['ships'] -= moved
        carrier['ships'] += moved
    else:
        returned = min(-amount, carrier['ships'])
        carrier['ships'] -= returned
        star['ships'] += returned


def set_transfer_target(state, actor_id, carrier_id, target, desired):
    carrier = get_carrier(state, carrier_id)
    if not carrier or carrier['ownerId'] != actor_id or carrier['dockedStarId'] is None:
        raise CommandError('Carrier must be docked at one of your stars.')
    star = get_star(state, carrier['dockedStarId'])
    if not star or star['ownerId'] != actor_id:
        raise CommandError('Carrier must be docked at one of your stars.')
    total_ships = carrier['ships'] + star['ships']
    desired_value = clamp(sanitize_whole_number(desired), 0, total_ships)
    if target == 'carrier':
        carrier['ships'] = desired_value
        star['ships'] = total_ships - desired_value
    else:
        star['ships'] = desired_value
        carrier['ships'] = total_ships - desired_value


def transfer_all_ships(state, actor_id, carrier_id, target):
    carrier = get_carrier(state, carrier_id)
    if not carrier or carrier['ownerId'] != actor_id or carrier['dockedStarId'] is None:
        raise CommandError('Carrier must be docked at one of your stars.')
    star = get_star(state, carrier['dockedStarId'])
    if not star or star['ownerId'] != actor_id:
        raise CommandError('Carrier must be docked at one of your stars.')
    total_ships = carrier['ships'] + star['ships']
    if target == 'carrier':
        carrier['ships'] = total_ships
        star['ships'] = 0
    else:
        star['ships'] = total_ships
        carrier['ships'] = 0


def clear_carrier_route(state, actor_id, carrier_id):
    carrier = get_carrier(state, carrier_id)
    if not carrier or carrier['ownerId'] != actor_id:
        raise CommandError('You can only edit routes for your own carriers.')
    carrier['route'] = []
    carrier['launchQueued'] = False
    carrier['resumeRouteAfterCombat'] = False


def remove_waypoint(state, actor_id, carrier_id, index):
    carrier = get_carrier(state, carrier_id)
    if not carrier or carrier['ownerId'] != actor_id:
        raise CommandError('You can only edit routes for your own carriers.')
    index = int(index)
    if index < 0 or index >= len(carrier['route']):
        raise CommandError('Waypoint no longer exists.')
    carrier['route'].pop(index)
    if not carrier['route']:
        carrier['launchQueued'] = False
        carrier['resumeRouteAfterCombat'] = False


def queue_waypoint(state, actor_id, carrier_id, star_id, order):
    carrier = get_carrier(state, carrier_id)
    if not carrier or carrier['ownerId'] != actor_id:
        raise CommandError('You can only edit routes for your own carriers.')
    anchor_waypoint = carrier['route'][-1] if carrier['route'] else None
    anchor_id = get_waypoint_star_id(anchor_waypoint) if anchor_waypoint else (carrier['transit']['toStarId'] if carrier['transit'] else carrier['dockedStarId'])
    if anchor_id is None or not can_travel_direct(state, carrier['ownerId'], anchor_id, star_id):
        raise CommandError('That leg is beyond propulsion range.')
    carrier['route'].append(create_waypoint(star_id, order))


def update_waypoint_order(state, actor_id, carrier_id, index, order):
    carrier = get_carrier(state, carrier_id)
    if not carrier or carrier['ownerId'] != actor_id:
        raise CommandError('You can only edit routes for your own carriers.')
    index = int(index)
    if index < 0 or index >= len(carrier['route']):
        raise CommandError('Waypoint no longer exists.')
    carrier['route'][index]['order'] = normalize_waypoint_order(order)


def set_research_focus(state, player, tech_id):
    if not is_valid_tech_id(tech_id) or not is_tech_enabled_in_settings(settings_for_state(state), tech_id):
        raise CommandError('Invalid research focus.')
    player['researchFocus'] = tech_id
    if player['queuedResearchFocus'] == tech_id:
        player['queuedResearchFocus'] = None


def queue_research_focus(state, player, tech_id):
    if not is_valid_tech_id(tech_id) or not is_tech_enabled_in_settings(settings_for_state(state), tech_id) or tech_id == player['researchFocus']:
        raise CommandError('That research focus is already active.')
    player['queuedResearchFocus'] = tech_id


def clear_research_queue(player, tech_id=None):
    if not tech_id or player['queuedResearchFocus'] == tech_id:
        player['queuedResearchFocus'] = None


def human_set_relation(state, actor_id, target_id, relation):
    if relation == 'alliance':
        request_alliance(state, actor_id, target_id)
        return
    target_player = get_player(state, target_id)
    if not target_player:
        raise CommandError('Unknown empire.')
    accepted = relation in {'war', 'truce', 'neutral'} or ai_accepts_relation(state, actor_id, target_id, relation)
    if not accepted:
        adjust_trust(state, actor_id, target_id, -0.05)
        raise CommandError(target_player['name'] + ' refused the proposal.')
    set_symmetric_relation(state, actor_id, target_id, relation)


def request_alliance(state, actor_id, target_id):
    settings = settings_for_state(state)
    if not settings['formalAlliances']:
        raise CommandError('Formal alliances are disabled in this room.')
    if actor_id == target_id:
        raise CommandError('You already command that empire.')
    actor = get_player(state, actor_id)
    target = get_player(state, target_id)
    if not target or target.get('defeated'):
        raise CommandError('That empire cannot answer diplomacy right now.')
    if actor['relations'][target_id] == 'alliance':
        raise CommandError('You are already allied.')
    reverse_request = find_pending_alliance_request(state, target_id, actor_id)
    if reverse_request:
        respond_alliance_request(state, actor_id, reverse_request['id'], True)
        return reverse_request
    existing = find_pending_alliance_request(state, actor_id, target_id)
    if existing:
        raise CommandError('Alliance request already sent.')
    if not target['isHuman']:
        if not ai_accepts_relation(state, actor_id, target_id, 'alliance'):
            adjust_trust(state, actor_id, target_id, -0.05)
            raise CommandError(target['name'] + ' refused the alliance proposal.')
        set_symmetric_relation(state, actor_id, target_id, 'alliance')
        return None
    request = {
        'id': state.get('nextAllianceRequestId', 1),
        'fromId': actor_id,
        'toId': target_id,
        'createdHour': state['clockHours'],
        'status': 'pending',
    }
    state['nextAllianceRequestId'] = request['id'] + 1
    state.setdefault('allianceRequests', []).insert(0, request)
    push_message(state, actor['name'] + ' proposed a formal alliance to ' + target['name'] + '.')
    return request


def respond_alliance_request(state, actor_id, request_id, accept):
    request = get_alliance_request(state, request_id)
    if not request or request.get('status') != 'pending' or request['toId'] != actor_id:
        raise CommandError('Alliance request is no longer available.')
    request['status'] = 'accepted' if accept else 'declined'
    state['allianceRequests'] = [entry for entry in state['allianceRequests'] if entry['id'] != request_id]
    if accept:
        set_symmetric_relation(state, request['fromId'], request['toId'], 'alliance')
    else:
        adjust_trust(state, request['fromId'], request['toId'], -0.03)
        push_message(state, get_player(state, actor_id)['name'] + ' declined an alliance proposal from ' + get_player(state, request['fromId'])['name'] + '.')
    return request


def ai_accepts_relation(state, actor_id, ai_id, relation):
    if relation == 'alliance' and not settings_for_state(state)['formalAlliances']:
        return False
    actor_power = compute_power(state, actor_id)
    ai_power = compute_power(state, ai_id)
    trust = get_player(state, actor_id)['trust'][ai_id]
    if relation == 'alliance':
        return trust > 0.45 or actor_power > ai_power * 1.08
    if relation == 'truce':
        return trust > 0.3 or ai_power < actor_power * 0.95
    return True


def gift_credits(state, actor_id, target_id, amount):
    actor = get_player(state, actor_id)
    target = get_player(state, target_id)
    value = sanitize_whole_number(amount)
    if value <= 0:
        raise CommandError('Gift amount must be above zero.')
    if not can_trade_with_player(state, actor_id, target_id):
        raise CommandError('Trade scanning rules prevent that transfer right now.')
    if actor['credits'] < value:
        raise CommandError('Not enough credits to send that gift.')
    actor['credits'] -= value
    target['credits'] += value
    adjust_trust(state, actor_id, target_id, min(0.22, 0.04 + value / 500.0))
    push_message(state, actor['name'] + ' transferred ' + str(value) + ' credits to ' + target['name'] + '.')


def share_tech(state, actor_id, target_id, tech_id):
    actor = get_player(state, actor_id)
    other = get_player(state, target_id)
    if actor['relations'][target_id] != 'alliance':
        raise CommandError('Only allies will accept direct tech sharing.')
    if not can_trade_with_player(state, actor_id, target_id):
        raise CommandError('Trade scanning rules prevent that exchange right now.')
    if not is_valid_tech_id(tech_id) or not is_tech_enabled_in_settings(settings_for_state(state), tech_id):
        raise CommandError('That technology is unavailable in this room.')
    if actor['tech'][tech_id] <= other['tech'][tech_id]:
        raise CommandError(other['name'] + ' already matches your ' + title_case(tech_id) + ' level.')
    cost = tech_share_cost(state, actor, other, tech_id)
    if actor['credits'] < cost:
        raise CommandError('You need ' + str(cost) + ' credits to coordinate the exchange.')
    actor['credits'] -= cost
    other['tech'][tech_id] += 1
    adjust_trust(state, actor_id, target_id, 0.18)
    push_message(state, actor['name'] + ' shared ' + title_case(tech_id) + ' research with ' + other['name'] + ' for ' + str(cost) + ' credits.')


def present_owners_at_star(state, star):
    owners = {}
    if star['ownerId'] is not None and star['ships'] > 0:
        owners[star['ownerId']] = True
    for carrier in docked_carriers_at_star(state, star['id']):
        if carrier['ships'] > 0:
            owners[carrier['ownerId']] = True
    return [int(owner_id) for owner_id in owners.keys()]


def defender_team_owners(state, star):
    owners = present_owners_at_star(state, star)
    if star['ownerId'] is None:
        return []
    return [owner_id for owner_id in owners if owner_id == star['ownerId'] or are_allied(state, owner_id, star['ownerId'])]


def attacker_team_owners(state, star, defenders):
    defender_set = set(defenders)
    if star['ownerId'] is None:
        return [owner_id for owner_id in present_owners_at_star(state, star) if owner_id not in defender_set]
    return [
        owner_id
        for owner_id in present_owners_at_star(state, star)
        if owner_id not in defender_set and can_attack_player(state, owner_id, star['ownerId'])
    ]


def ships_for_owner_at_star(state, star, owner_id):
    total = 0
    if star['ownerId'] == owner_id:
        total += star['ships']
    total += docked_carrier_ships_at_star(state, star['id'], owner_id)
    return total


def team_ships_at_star(state, star, owner_ids):
    return sum(ships_for_owner_at_star(state, star, owner_id) for owner_id in owner_ids)


def best_weapons_for_team(state, owner_ids):
    return max([get_player(state, owner_id)['tech']['weapons'] for owner_id in owner_ids] or [0])


def largest_owner_in_team(state, star, owner_ids):
    best_owner = owner_ids[0]
    best_ships = -1
    for owner_id in owner_ids:
        ships = ships_for_owner_at_star(state, star, owner_id)
        if ships > best_ships:
            best_owner = owner_id
            best_ships = ships
    return best_owner


def team_entities_at_star(state, star, owner_ids):
    owner_set = set(owner_ids)
    entities = []
    if star['ownerId'] is not None and star['ownerId'] in owner_set and star['ships'] > 0:
        entities.append({'type': 'star'})
    for carrier in docked_carriers_at_star(state, star['id']):
        if carrier['ownerId'] in owner_set and carrier['ships'] > 0:
            entities.append({'type': 'carrier', 'id': carrier['id']})
    return entities


def entity_ship_count(state, star, entity):
    if entity['type'] == 'star':
        return star['ships']
    carrier = get_carrier(state, entity['id'])
    return carrier['ships'] if carrier else 0


def apply_damage_to_entity(state, star, entity, damage):
    if entity['type'] == 'star':
        star['ships'] = max(0, star['ships'] - damage)
        return
    carrier = get_carrier(state, entity['id'])
    if not carrier:
        return
    carrier['ships'] = max(0, carrier['ships'] - damage)
    if carrier['ships'] <= 0:
        destroy_carrier(state, carrier['id'], carrier['name'] + ' was destroyed at ' + star['name'] + '.')


def apply_damage_to_team(state, star, owner_ids, damage):
    entities = team_entities_at_star(state, star, owner_ids)
    index = 0
    while damage > 0 and entities:
        entity = entities[index % len(entities)]
        apply_damage_to_entity(state, star, entity, 1)
        damage -= 1
        entities = [candidate for candidate in entities if entity_ship_count(state, star, candidate) > 0]
        index += 1


def clear_docked_carriers_for_owner(state, star_id, owner_id):
    if owner_id is None:
        return
    for carrier in list(docked_carriers_at_star(state, star_id, owner_id)):
        destroy_carrier(state, carrier['id'], carrier['name'] + ' was lost when ' + get_star(state, star_id)['name'] + ' fell.')


def capture_star(state, star, owner_id, surviving_ships):
    previous_owner = star['ownerId']
    clear_docked_carriers_for_owner(state, star['id'], previous_owner)
    if previous_owner is not None and previous_owner != owner_id:
        salvage = star['economy'] * 10
        get_player(state, owner_id)['credits'] += salvage
        star['economy'] = 0
        adjust_trust(state, previous_owner, owner_id, -0.16)
        if salvage > 0:
            push_message(state, get_player(state, owner_id)['name'] + ' salvaged ' + str(salvage) + ' credits from ' + star['name'] + '.')
    star['ownerId'] = owner_id
    star['shipProgress'] = 0
    star['ships'] = max(0, surviving_ships)
    star['invaderOwnerId'] = None
    star['invaderShips'] = 0
    push_message(state, get_player(state, owner_id)['name'] + ' captured ' + star['name'] + '.')


def star_has_combat(state, star):
    owners = present_owners_at_star(state, star)
    if star['ownerId'] is None:
        for first_index in range(len(owners)):
            for second_index in range(first_index + 1, len(owners)):
                if can_attack_player(state, owners[first_index], owners[second_index]) and can_attack_player(state, owners[second_index], owners[first_index]):
                    return True
        return False
    defenders = defender_team_owners(state, star)
    attackers = attacker_team_owners(state, star, defenders)
    return len(attackers) > 0 and team_ships_at_star(state, star, attackers) > 0


def execute_carrier_arrival_order(state, carrier, star, order):
    transfer = 0
    detail = ''
    if order['type'] == 'drop_all':
        transfer = carrier['ships']
        star['ships'] += transfer
        carrier['ships'] = 0
        detail = 'dropped all ships'
    elif order['type'] == 'collect_all':
        transfer = star['ships']
        carrier['ships'] += transfer
        star['ships'] = 0
        detail = 'collected all ships'
    elif order['type'] == 'drop_amount':
        transfer = min(order['amount'], carrier['ships'])
        star['ships'] += transfer
        carrier['ships'] -= transfer
        detail = 'dropped ' + str(transfer) + ' ships'
    elif order['type'] == 'collect_amount':
        transfer = min(order['amount'], star['ships'])
        carrier['ships'] += transfer
        star['ships'] -= transfer
        detail = 'collected ' + str(transfer) + ' ships'
    elif order['type'] == 'garrison':
        if star['ships'] < order['amount']:
            transfer = min(order['amount'] - star['ships'], carrier['ships'])
            star['ships'] += transfer
            carrier['ships'] -= transfer
            detail = 'reinforced to a garrison of ' + str(star['ships'])
        elif star['ships'] > order['amount']:
            transfer = star['ships'] - order['amount']
            star['ships'] -= transfer
            carrier['ships'] += transfer
            detail = 'trimmed the garrison to ' + str(star['ships'])
    if detail:
        push_message(state, carrier['name'] + ' ' + detail + ' at ' + star['name'] + '.')


def arrive_carrier(state, carrier):
    transit = carrier['transit']
    destination = get_star(state, transit['toStarId'])
    arrival_order = normalize_waypoint_order(transit['order'])
    carrier['transit'] = None
    carrier['dockedStarId'] = destination['id']
    if destination['ownerId'] is None and destination['ships'] <= 0 and len(docked_carriers_at_star(state, destination['id'])) == 1:
        claim_neutral_star(state, destination, carrier['ownerId'])
    push_message(state, carrier['name'] + ' arrived at ' + destination['name'] + '.')
    if destination['ownerId'] == carrier['ownerId'] or are_allied(state, carrier['ownerId'], destination['ownerId']):
        if destination['ownerId'] == carrier['ownerId']:
            execute_carrier_arrival_order(state, carrier, destination, arrival_order)


def advance_carriers(state):
    arrivals_by_star = {}
    for carrier in list(state['carriers']):
        if not carrier['transit']:
            continue
        carrier['transit']['hoursRemaining'] -= 1
        if carrier['transit']['hoursRemaining'] <= 0:
            arrivals_by_star.setdefault(carrier['transit']['toStarId'], []).append(carrier)
    for star_id, arrivals in list(arrivals_by_star.items()):
        star = get_star(state, int(star_id))
        arrivals = list(arrivals)
        if star['ownerId'] is None and star['ships'] <= 0 and len(docked_carriers_at_star(state, star['id'])) == 0:
            arrivals.sort(key=lambda candidate: candidate['transit']['finalTickDistance'])
        for carrier in arrivals:
            arrive_carrier(state, carrier)
        if not star_has_combat(state, star):
            for carrier in arrivals:
                if carrier['dockedStarId'] == star['id'] and carrier['route'] and star['ownerId'] == carrier['ownerId']:
                    try:
                        launch_carrier_if_possible(state, carrier)
                    except CommandError:
                        pass
        else:
            for carrier in arrivals:
                if carrier['dockedStarId'] == star['id'] and carrier['route']:
                    carrier['resumeRouteAfterCombat'] = True


def resolve_battle_at_star(state, star):
    while star_has_combat(state, star):
        if star['ownerId'] is None:
            neutral_owners = present_owners_at_star(state, star)
            if len(neutral_owners) == 1:
                claim_neutral_star(state, star, neutral_owners[0])
                break
        defenders = defender_team_owners(state, star)
        attackers = attacker_team_owners(state, star, defenders)
        defender_ships = team_ships_at_star(state, star, defenders)
        attacker_ships = team_ships_at_star(state, star, attackers)
        if attacker_ships <= 0:
            break
        if defender_ships <= 0:
            capture_star(state, star, largest_owner_in_team(state, star, attackers), 0)
            continue
        defender_weapons = best_weapons_for_team(state, defenders) + 1
        attacker_weapons = best_weapons_for_team(state, attackers)
        battle_start_text = 'Combat at ' + star['name'] + ': defenders (' + str(defender_ships) + ', W' + str(defender_weapons) + ') vs attackers (' + str(attacker_ships) + ', W' + str(attacker_weapons) + ').'
        while defender_ships > 0 and attacker_ships > 0:
            apply_damage_to_team(state, star, attackers, defender_weapons)
            attacker_ships = team_ships_at_star(state, star, attackers)
            if attacker_ships <= 0:
                break
            apply_damage_to_team(state, star, defenders, attacker_weapons)
            defender_ships = team_ships_at_star(state, star, defenders)
        if team_ships_at_star(state, star, attackers) > 0:
            new_owner = largest_owner_in_team(state, star, attackers)
            capture_star(state, star, new_owner, 0)
            push_message(state, battle_start_text + ' Attackers won.')
        else:
            push_message(state, battle_start_text + ' Defenders won.')
            break


def resolve_all_battles(state):
    for star in state['stars']:
        if star_has_combat(state, star):
            resolve_battle_at_star(state, star)


def resume_interrupted_carrier_routes(state):
    for carrier in state['carriers']:
        if not carrier.get('resumeRouteAfterCombat'):
            continue
        if carrier['transit'] or carrier['dockedStarId'] is None or not carrier['route']:
            if not carrier['route']:
                carrier['resumeRouteAfterCombat'] = False
            continue
        star = get_star(state, carrier['dockedStarId'])
        if not star:
            carrier['resumeRouteAfterCombat'] = False
            continue
        if star_has_combat(state, star):
            continue
        if star['ownerId'] != carrier['ownerId']:
            carrier['resumeRouteAfterCombat'] = False
            continue
        try:
            launch_carrier_if_possible(state, carrier)
        except CommandError:
            carrier['resumeRouteAfterCombat'] = False


def launch_queued_carriers(state):
    for carrier in state['carriers']:
        if not carrier.get('launchQueued'):
            continue
        carrier['launchQueued'] = False
        if carrier['transit'] or carrier['dockedStarId'] is None or not carrier['route']:
            continue
        try:
            launch_carrier_if_possible(state, carrier)
        except CommandError:
            push_message(state, carrier['name'] + ' could not launch and remains docked.')


def ships_produced_per_cycle(player, stats):
    return stats['industry'] * (2 + player['tech']['manufacturing'])


def ships_produced_per_tick(player, stats):
    return ships_produced_per_cycle(player, stats) / PRODUCTION_CYCLE_HOURS


def research_produced_per_cycle(state, player, stats):
    experimentation_bonus = player['tech']['experimentation'] if settings_for_state(state)['experimentationEnabled'] else 0
    return stats['science'] * (2 + experimentation_bonus)


def research_produced_per_tick(state, player, stats):
    return research_produced_per_cycle(state, player, stats) / PRODUCTION_CYCLE_HOURS


def resolve_ship_production_tick(state):
    for player in state['players']:
        if player['defeated']:
            continue
        for star in owned_stars_for(state, player['id']):
            if star['industry'] <= 0:
                continue
            star['shipProgress'] = (star.get('shipProgress') or 0) + ships_produced_per_tick(player, {'industry': star['industry']})
            completed_ships = int(math.floor(star['shipProgress']))
            if completed_ships > 0:
                star['shipProgress'] -= completed_ships
                star['ships'] += completed_ships


def resolve_banking_cycle(state):
    for player in state['players']:
        if player['defeated']:
            continue
        stars = owned_stars_for(state, player['id'])
        if not stars:
            player['defeated'] = True
            continue
        economy = sum(star['economy'] for star in stars)
        player['credits'] += economy * (6 + player['tech']['banking'] * 2)
    push_message(state, 'Economic cycle resolved across the galaxy.')
    bulletin = cycle_bulletin_text(state)
    if bulletin:
        push_bulletin(state, bulletin, None, 'news')


def grant_research(state, player, amount):
    if amount <= 0:
        return
    player['researchProgress'] += amount
    while True:
        focus = player['researchFocus']
        cost = research_cost(state, focus, player['tech'][focus])
        if player['researchProgress'] < cost:
            break
        player['researchProgress'] -= cost
        player['tech'][focus] += 1
        push_message(state, player['name'] + ' advanced ' + title_case(focus) + ' to level ' + str(player['tech'][focus]) + '.')
        if player['queuedResearchFocus'] and player['queuedResearchFocus'] != focus:
            push_message(state, player['name'] + ' shifted research to ' + title_case(player['queuedResearchFocus']) + '.')
            player['researchFocus'] = player['queuedResearchFocus']
            player['queuedResearchFocus'] = None


def resolve_research_tick(state):
    for player in state['players']:
        if player['defeated']:
            continue
        stats = compute_player_stats(state, player['id'])
        if not stats['stars']:
            continue
        grant_research(state, player, research_produced_per_tick(state, player, stats))


def choose_ai_research(state, player):
    enabled_techs = enabled_tech_ids_for_settings(settings_for_state(state))
    lowest = enabled_techs[0]
    for tech_id in enabled_techs[1:]:
        if player['tech'][tech_id] < player['tech'][lowest]:
            lowest = tech_id
    player['researchFocus'] = lowest
    player['queuedResearchFocus'] = None


def ai_diplomacy(state, ai):
    ai_power = compute_power(state, ai['id'])
    for index, other in enumerate(state['players']):
        if index == ai['id'] or other['defeated']:
            continue
        relation = ai['relations'][index]
        other_power = compute_power(state, index)
        roll = random_from_state(state)
        if relation == 'war' and ai_power < other_power * 0.8 and roll > 0.6:
            set_symmetric_relation(state, ai['id'], index, 'truce')
        elif relation == 'neutral' and ai_power > other_power * 1.15 and roll > 0.7:
            set_symmetric_relation(state, ai['id'], index, 'war')
        elif settings_for_state(state)['formalAlliances'] and relation == 'neutral' and ai_power < other_power * 0.7 and roll > 0.76:
            set_symmetric_relation(state, ai['id'], index, 'alliance')


def ai_spend(state, ai):
    settings = settings_for_state(state)
    stars = sorted(owned_stars_for(state, ai['id']), key=lambda star: (star['ships'] + star['industry'] * 2))
    for star in stars:
        gate_price = gate_cost(state, ai)
        if settings['gateBuild'] != 'disabled' and ai['credits'] >= gate_price and not star['gate'] and star['industry'] >= 2 and random_from_state(state) > 0.64:
            ai['credits'] -= gate_price
            star['gate'] = True
        if can_upgrade_star(ai, star, 'industry') and ai['credits'] >= upgrade_cost(state, star, 'industry', ai):
            ai['credits'] -= upgrade_cost(state, star, 'industry', ai)
            star['industry'] += 1
        elif can_upgrade_star(ai, star, 'economy') and ai['credits'] >= upgrade_cost(state, star, 'economy', ai):
            ai['credits'] -= upgrade_cost(state, star, 'economy', ai)
            star['economy'] += 1
        elif can_upgrade_star(ai, star, 'science') and ai['credits'] >= upgrade_cost(state, star, 'science', ai):
            ai['credits'] -= upgrade_cost(state, star, 'science', ai)
            star['science'] += 1
        carrier_price = carrier_cost(state)
        if ai['credits'] >= carrier_price and count_carriers_docked_at(state, star['id'], ai['id']) < 1 and random_from_state(state) > 0.62:
            ai['credits'] -= carrier_price
            create_carrier_at_star(state, ai['id'], star['id'])


def choose_ai_target(state, ai_id, origin_id):
    origin = get_star(state, origin_id)
    best = None
    best_score = -float('inf')
    for target in state['stars']:
        if target['id'] == origin['id'] or not can_travel_direct(state, ai_id, origin['id'], target['id']):
            continue
        score = 0
        if target['ownerId'] is None:
            score += 24 + target['naturalResources'] * 0.7 - target['ships'] * 1.5
        elif target['ownerId'] != ai_id and is_hostile(state, ai_id, target['ownerId']):
            score += 14 + target['naturalResources'] * 0.45 + target['industry'] * 3 + target['economy'] * 2 - target['ships'] * 1.2
        else:
            score += 4 - target['ships'] * 0.4
        score -= distance_between_stars(origin, target) * 0.005
        if score > best_score:
            best_score = score
            best = target
    return best if best_score > 4 else None


def ai_move_carriers(state, ai):
    for carrier in [candidate for candidate in state['carriers'] if candidate['ownerId'] == ai['id']]:
        if carrier['transit'] or carrier['route']:
            continue
        docked = get_star(state, carrier['dockedStarId']) if carrier['dockedStarId'] is not None else None
        if not docked or docked['ownerId'] != ai['id']:
            continue
        if carrier['ships'] < 10 and docked['ships'] > 10:
            drawn = min(docked['ships'] - 5, 10 - carrier['ships'])
            if drawn > 0:
                docked['ships'] -= drawn
                carrier['ships'] += drawn
        if carrier['ships'] <= 0:
            continue
        target = choose_ai_target(state, ai['id'], docked['id'])
        if target:
            carrier['route'].append(create_waypoint(target['id'], default_waypoint_order()))
            try:
                launch_carrier_if_possible(state, carrier)
            except CommandError:
                pass


def run_ai_turn(state):
    for ai in state['players']:
        if ai['isHuman'] or ai['defeated']:
            continue
        choose_ai_research(state, ai)
        ai_diplomacy(state, ai)
        ai_spend(state, ai)
        ai_move_carriers(state, ai)


def evaluate_victory(state):
    alive = []
    for player in state['players']:
        was_defeated = bool(player.get('defeated'))
        player['defeated'] = len(owned_stars_for(state, player['id'])) == 0
        if player['defeated'] and not was_defeated:
            push_bulletin(state, format_bulletin_template('playerDefeated', player=player['name']), None, 'news')
        if not player['defeated']:
            alive.append(player['id'])
    if len(alive) <= 1:
        state['paused'] = True
        state['running'] = False
        if alive:
            text = format_bulletin_template('winnerControlsReach', player=get_player(state, alive[0])['name'])
            push_message(state, text)
            push_bulletin(state, text, None, 'news')
        else:
            text = format_bulletin_template('allEmpiresFallen')
            push_message(state, text)
            push_bulletin(state, text, None, 'news')


def advance_game_hour(state):
    state['clockHours'] += 1
    state['productionCountdown'] = PRODUCTION_CYCLE_HOURS - (state['clockHours'] % PRODUCTION_CYCLE_HOURS)
    if state['productionCountdown'] == 0:
        state['productionCountdown'] = PRODUCTION_CYCLE_HOURS
    advance_carriers(state)
    resolve_all_battles(state)
    resume_interrupted_carrier_routes(state)
    launch_queued_carriers(state)
    resolve_research_tick(state)
    resolve_ship_production_tick(state)
    if state['clockHours'] % PRODUCTION_CYCLE_HOURS == 0:
        resolve_banking_cycle(state)
    if state['clockHours'] % AI_INTERVAL_HOURS == 0:
        run_ai_turn(state)
    update_player_stats(state)
    evaluate_victory(state)


def advance_game_hours(state, hours):
    for _ in range(int(hours)):
        advance_game_hour(state)

def apply_command(state, actor_id, command, payload=None):
    payload = payload or {}
    if actor_id is None and command not in {'toggle_pause', 'set_speed', 'advance_24', 'new_game'}:
        raise CommandError('This room slot is not assigned to an empire.')
    if command == 'toggle_pause':
        state['paused'] = not state['paused']
        if not state['paused']:
            state['started'] = True
        return
    if command == 'set_speed':
        state['speed'] = sanitize_ticks_per_hour(payload.get('speed', state.get('speed', 1)), state.get('speed', 1))
        state['paused'] = False
        state['started'] = True
        return
    if command == 'advance_24':
        state['started'] = True
        advance_game_hours(state, 24)
        return
    if command == 'upgrade_star':
        upgrade_selected_star(state, actor_id, int(payload['starId']), payload['field'])
        return
    if command == 'batch_upgrade_empire':
        batch_upgrade_empire(state, actor_id, payload['field'], payload.get('budget', 0))
        return
    if command == 'build_gate':
        build_gate(state, actor_id, int(payload['starId']))
        return
    if command == 'build_carrier':
        build_carrier(state, actor_id, int(payload['starId']))
        return
    if command == 'transfer_ships':
        transfer_ships(state, actor_id, int(payload['carrierId']), int(payload.get('amount', 0)))
        return
    if command == 'set_transfer_target':
        set_transfer_target(state, actor_id, int(payload['carrierId']), payload['target'], payload.get('desired', 0))
        return
    if command == 'transfer_all':
        transfer_all_ships(state, actor_id, int(payload['carrierId']), payload['target'])
        return
    if command == 'launch_carrier':
        carrier = get_carrier(state, int(payload['carrierId']))
        if not carrier or carrier['ownerId'] != actor_id:
            raise CommandError('You can only launch your own carriers.')
        queue_carrier_launch(state, carrier)
        return
    if command == 'clear_route':
        clear_carrier_route(state, actor_id, int(payload['carrierId']))
        return
    if command == 'remove_waypoint':
        remove_waypoint(state, actor_id, int(payload['carrierId']), int(payload['index']))
        return
    if command == 'queue_waypoint':
        queue_waypoint(state, actor_id, int(payload['carrierId']), int(payload['starId']), payload.get('order'))
        return
    if command == 'update_waypoint_order':
        update_waypoint_order(state, actor_id, int(payload['carrierId']), int(payload['index']), payload.get('order'))
        return
    if command == 'set_research':
        set_research_focus(state, get_player(state, actor_id), payload['tech'])
        return
    if command == 'queue_research':
        queue_research_focus(state, get_player(state, actor_id), payload['tech'])
        return
    if command == 'clear_research_queue':
        clear_research_queue(get_player(state, actor_id), payload.get('tech'))
        return
    if command == 'set_relation':
        human_set_relation(state, actor_id, int(payload['targetId']), payload['relation'])
        return
    if command == 'request_alliance':
        request_alliance(state, actor_id, int(payload['targetId']))
        return
    if command == 'respond_alliance_request':
        respond_alliance_request(state, actor_id, int(payload['requestId']), sanitize_bool(payload.get('accept'), False))
        return
    if command == 'send_credits':
        gift_credits(state, actor_id, int(payload['targetId']), payload.get('amount', 0))
        return
    if command == 'share_tech':
        share_tech(state, actor_id, int(payload['targetId']), payload.get('tech'))
        return
    if command == 'set_scan_sharing':
        update_scan_sharing(state, actor_id, int(payload['targetId']), payload.get('mode', 'custom'), payload.get('starIds'))
        return
    if command == 'create_mail_thread':
        create_mail_thread(state, actor_id, payload.get('participantIds'), payload.get('subject'), payload.get('body'))
        return
    if command == 'reply_mail_thread':
        reply_mail_thread(state, actor_id, int(payload['threadId']), payload.get('body'))
        return
    if command == 'post_bulletin':
        post_bulletin(state, actor_id, payload.get('text'))
        return
    raise CommandError('Unsupported command: ' + command)


def create_perspective_mapping(total_players, viewer_player_id):
    order = [viewer_player_id] + [player_id for player_id in range(total_players) if player_id != viewer_player_id]
    old_to_new = {old_id: new_id for new_id, old_id in enumerate(order)}
    return order, old_to_new


def remap_player_map(mapping, old_to_new):
    remapped = {}
    for old_key, value in mapping.items():
        remapped[old_to_new[int(old_key)]] = value
    return remapped


def remap_owner_id(value, old_to_new):
    if value is None:
        return None
    return old_to_new[int(value)]


def remap_scan_sharing(mapping, old_to_new):
    remapped = {}
    for old_key, value in (mapping or {}).items():
        remapped[old_to_new[int(old_key)]] = normalize_scan_sharing_config(value)
    return remapped


def serialize_state_for_player(state, viewer_player_id):
    snapshot = copy.deepcopy(state)
    order, old_to_new = create_perspective_mapping(len(snapshot['players']), viewer_player_id)
    original_players = copy.deepcopy(snapshot['players'])
    viewer_visibility = compute_visibility_data(state, viewer_player_id) if is_dark_galaxy_active(state) else None
    visible_carrier_ids = None
    if viewer_visibility is not None:
        visible_carrier_ids = {
            carrier['id'] for carrier in state['carriers']
            if is_carrier_visible_to_player(state, carrier, viewer_player_id, viewer_visibility)
        }
    snapshot['players'] = []
    viewer = original_players[viewer_player_id]
    for new_id, old_id in enumerate(order):
        player = original_players[old_id]
        player['id'] = new_id
        player['relations'] = remap_player_map(player['relations'], old_to_new)
        player['trust'] = remap_player_map(player['trust'], old_to_new)
        player['hostilityUntil'] = remap_player_map(player.get('hostilityUntil', {}), old_to_new)
        player['scanSharing'] = remap_scan_sharing(player.get('scanSharing', {}), old_to_new) if old_id == viewer_player_id else remap_scan_sharing({viewer_player_id: get_scan_sharing_config(player, viewer_player_id)}, old_to_new)
        if old_id != viewer_player_id and viewer['relations'].get(old_id) != 'alliance':
            player['researchFocus'] = None
            player['queuedResearchFocus'] = None
            player['researchProgress'] = 0
        player['stats'] = None
        snapshot['players'].append(player)
    for star in snapshot['stars']:
        star['ownerId'] = remap_owner_id(star['ownerId'], old_to_new)
        star['invaderOwnerId'] = remap_owner_id(star['invaderOwnerId'], old_to_new)
    if visible_carrier_ids is not None:
        snapshot['carriers'] = [carrier for carrier in snapshot['carriers'] if carrier['id'] in visible_carrier_ids]
    for carrier in snapshot['carriers']:
        carrier['ownerId'] = remap_owner_id(carrier['ownerId'], old_to_new)
    snapshot['mailThreads'] = [
        thread for thread in snapshot.get('mailThreads', [])
        if viewer_player_id in thread.get('participantIds', [])
    ]
    for thread in snapshot['mailThreads']:
        thread['participantIds'] = [old_to_new[int(participant_id)] for participant_id in thread.get('participantIds', [])]
        for message in thread.get('messages', []):
            message['authorId'] = remap_owner_id(message.get('authorId'), old_to_new)
    snapshot['allianceRequests'] = [
        request for request in snapshot.get('allianceRequests', [])
        if viewer_player_id in {request.get('fromId'), request.get('toId')}
    ]
    for request in snapshot['allianceRequests']:
        request['fromId'] = remap_owner_id(request.get('fromId'), old_to_new)
        request['toId'] = remap_owner_id(request.get('toId'), old_to_new)
    for bulletin in snapshot.get('bulletins', []):
        bulletin['authorId'] = remap_owner_id(bulletin.get('authorId'), old_to_new)
    snapshot['selection'] = None
    snapshot['visibility'] = {}
    return snapshot
