import copy
import math

from .common import (
    clamp,
    distance_between_stars,
    distance_to_point,
    lerp,
    make_message,
    push_message,
    random_from_state,
    sanitize_bool,
    sanitize_choice,
    sanitize_natural_resources,
    sanitize_research_progress,
    sanitize_text,
    sanitize_ticks_per_hour,
    sanitize_whole_number,
    title_case,
)
from .config import (
    AI_INTERVAL_HOURS,
    DEFAULT_PLAYER_COUNT,
    DEVELOPMENT_COST_MULTIPLIERS,
    DISTANCE_SETTING_MULTIPLIERS,
    EMPIRES,
    INTEL_FOCUS_CHANGE_COOLDOWN_HOURS,
    INTEL_RECON_COOLDOWN_HOURS,
    INTEL_RECON_COST,
    INTEL_RECON_RADIUS,
    MAX_BULLETINS,
    MAX_BULLETIN_POST_LENGTH,
    MAX_INTEL_REPORTS,
    MAX_LAUNCH_ALERTS,
    MAX_MAIL_BODY_LENGTH,
    MAX_MAIL_SUBJECT_LENGTH,
    MAX_MAIL_THREADS,
    MAX_MESSAGES,
    MAX_PLAYER_COUNT,
    MAX_THREAD_MESSAGES,
    MIN_PLAYER_COUNT,
    PRODUCTION_CYCLE_HOURS,
    RANDOM_GATE_CHANCES,
    REAL_MS_PER_GAME_HOUR,
    RESEARCH_COST_MULTIPLIERS,
    RESOURCE_RICHNESS_OFFSETS,
    STARS_PER_PLAYER,
    STAR_NAMES,
    TECH_IDS,
    TRADE_COST_MODES,
    WAYPOINT_ORDER_TYPES,
    WORMHOLE_DENSITY_MULTIPLIERS,
)
from .content import BULLETIN_TEXT, format_bulletin_template
from .errors import CommandError
from .settings import (
    default_game_settings,
    default_research_focus_for_settings,
    enabled_tech_ids_for_settings,
    estimate_star_count,
    galaxy_scale_for_players,
    generate_natural_resources,
    is_tech_enabled_in_settings,
    sanitize_game_settings,
    sanitize_player_count,
    settings_for_state,
)
from .worldgen import (
    assign_homeworlds,
    create_new_game,
    create_player_record,
    create_star_record,
    create_starting_carriers,
    create_wormholes,
    empire_template_for_index,
    find_closest_unclaimed_star,
    generate_empire_name,
    generate_stars,
    homeworld_anchor,
    initialize_relations,
    point_in_terrain_region,
    scan_range_multiplier_for_path,
    scan_source_range_multiplier,
    travel_time_multiplier_for_segment,
    seed_neutral_stars,
    too_close,
)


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


def default_trust_value(first_id, second_id):
    return 0.35 + abs(math.sin((first_id + 1) * (second_id + 2))) * 0.2


def relation_between(state, first_id, second_id):
    if first_id is None or second_id is None:
        return 'neutral'
    player = get_player(state, first_id)
    if not player:
        return 'neutral'
    relations = player.get('relations') or {}
    return relations.get(second_id, relations.get(str(second_id), 'neutral'))


def trust_between(state, first_id, second_id):
    if first_id is None or second_id is None:
        return 0.5
    player = get_player(state, first_id)
    if not player:
        return default_trust_value(first_id, second_id)
    trust_map = player.get('trust') or {}
    raw_value = trust_map.get(second_id, trust_map.get(str(second_id)))
    if raw_value is None:
        return default_trust_value(first_id, second_id)
    try:
        return clamp(float(raw_value), 0, 1)
    except (TypeError, ValueError):
        return default_trust_value(first_id, second_id)


def normalize_player_intel_memory(memory):
    normalized = {'stars': {}, 'carriers': {}, 'players': {}, 'reports': [], 'launchAlerts': []}
    if not isinstance(memory, dict):
        return normalized
    for key in ('stars', 'carriers', 'players'):
        source = memory.get(key) or {}
        if not isinstance(source, dict):
            continue
        bucket = {}
        for raw_id, value in source.items():
            normalized_id = sanitize_whole_number(raw_id)
            if value is None:
                continue
            bucket[str(normalized_id)] = value
        normalized[key] = bucket
    for key, limit in (('reports', MAX_INTEL_REPORTS), ('launchAlerts', MAX_LAUNCH_ALERTS)):
        source = memory.get(key) or []
        if not isinstance(source, list):
            continue
        bucket = []
        for value in source:
            if isinstance(value, dict):
                bucket.append(value)
        normalized[key] = bucket[:limit]
    return normalized


def sanitize_intel_focus_target(value, player_id, total_players):
    if value is None or value == '':
        return None
    try:
        normalized = int(value)
    except (TypeError, ValueError):
        return None
    if normalized < 0 or normalized >= total_players or normalized == player_id:
        return None
    return normalized


def intel_focus_target_id_for_player(state, player_id):
    player = get_player(state, player_id)
    if not player:
        return None
    return sanitize_intel_focus_target(player.get('intelFocusTargetId'), player_id, len(state.get('players') or []))


def normalize_runtime_state(state):
    players = state.get('players') or []
    total_players = len(players)
    for player in players:
        player_id = sanitize_whole_number(player.get('id'))
        player['id'] = player_id
        normalized_relations = {}
        normalized_trust = {}
        normalized_hostility = {}
        relations = player.get('relations') or {}
        trust_map = player.get('trust') or {}
        hostility_map = player.get('hostilityUntil') or {}
        for other_id in range(total_players):
            if other_id == player_id:
                continue
            relation = relations.get(other_id, relations.get(str(other_id), 'neutral'))
            normalized_relations[other_id] = sanitize_choice(relation, {'neutral', 'truce', 'war', 'alliance'}, 'neutral')
            raw_trust = trust_map.get(other_id, trust_map.get(str(other_id)))
            if raw_trust is None:
                normalized_trust[other_id] = default_trust_value(player_id, other_id)
            else:
                try:
                    normalized_trust[other_id] = clamp(float(raw_trust), 0, 1)
                except (TypeError, ValueError):
                    normalized_trust[other_id] = default_trust_value(player_id, other_id)
            raw_until = hostility_map.get(other_id, hostility_map.get(str(other_id)))
            if raw_until is not None:
                normalized_hostility[other_id] = sanitize_whole_number(raw_until)
        player['relations'] = normalized_relations
        player['trust'] = normalized_trust
        player['hostilityUntil'] = normalized_hostility
        player['intelFocusTargetId'] = sanitize_intel_focus_target(player.get('intelFocusTargetId'), player_id, total_players)
        player['intelFocusReadyHour'] = sanitize_whole_number(player.get('intelFocusReadyHour'))
        player['intelReconReadyHour'] = sanitize_whole_number(player.get('intelReconReadyHour'))
        player['intelMemory'] = normalize_player_intel_memory(player.get('intelMemory'))
    state['nextIntelEventId'] = max(1, sanitize_whole_number(state.get('nextIntelEventId')) or 1)
    return state


def has_match_started(state):
    return bool(state and (state.get('started') or state.get('clockHours', 0) > 0 or not state.get('paused', False)))


def is_dark_galaxy_active(state):
    mode = settings_for_state(state)['darkGalaxy']
    if mode == 'dark_galaxy':
        return True
    if mode == 'dark_start':
        return not has_match_started(state)
    return False


def effective_scan_range_for_pair(base_range, terrain_regions, source_point, target_point, source_star=None):
    source_multiplier = scan_source_range_multiplier(terrain_regions, source_star)
    path_multiplier = scan_range_multiplier_for_path(terrain_regions, source_point, target_point)
    return base_range * source_multiplier * path_multiplier


def reveal_visible_stars_from_source(state, source_point, source_star, base_range, terrain_regions, visible, queue):
    max_range = base_range * scan_source_range_multiplier(terrain_regions, source_star)
    for star in state['stars']:
        if visible.get(star['id']):
            continue
        if distance_to_point(star, source_point) > max_range:
            continue
        effective_range = effective_scan_range_for_pair(base_range, terrain_regions, source_point, star, source_star)
        if distance_to_point(star, source_point) > effective_range:
            continue
        visible[star['id']] = True
        queue.append(star['id'])


def reveal_star_by_id(state, star_id, visible):
    star = get_star(state, star_id)
    if not star or visible.get(star['id']):
        return
    visible[star['id']] = True


def compute_visibility_data(state, player_id):
    player = get_player(state, player_id)
    if not player:
        return {'visible': {}, 'scanSources': []}

    base_range = scanning_range(player)
    terrain_regions = state.get('terrainRegions') or []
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
        scan_sources.append({'x': star['x'], 'y': star['y'], 'z': star['z'], 'starId': star_id})
        reveal_visible_stars_from_source(state, star, star, base_range, terrain_regions, visible, queue)

    def add_point_scan_source(point):
        scan_sources.append({'x': point['x'], 'y': point['y'], 'z': point['z'], 'starId': None})
        reveal_visible_stars_from_source(state, point, None, base_range, terrain_regions, visible, queue)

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
            reveal_star_by_id(state, neighbor_id, visible)

    return {'visible': visible, 'scanSources': scan_sources}


def discover_terrain_region_ids_for_player(state, player_id, visibility_data=None):
    regions = state.get('terrainRegions') or []
    if not regions:
        return set()
    player = get_player(state, player_id)
    if not player:
        return set()

    discovered = {sanitize_whole_number(region_id) for region_id in (player.get('terrainDiscoveries') or [])}
    if not is_dark_galaxy_active(state):
        discovered = {int(region.get('id', -1)) for region in regions if region.get('id') is not None}
    else:
        data = visibility_data or compute_visibility_data(state, player_id)
        visible_star_ids = {int(star_id) for star_id, is_visible in data['visible'].items() if is_visible}
        for region in regions:
            region_id = sanitize_whole_number(region.get('id')) if region.get('id') is not None else -1
            if region_id < 0:
                continue
            star_ids = [sanitize_whole_number(star_id) for star_id in (region.get('starIds') or [])]
            if any(star_id in visible_star_ids for star_id in star_ids):
                discovered.add(region_id)
                continue
            for source in data['scanSources']:
                if point_in_terrain_region(source, region):
                    discovered.add(region_id)
                    break

    player['terrainDiscoveries'] = sorted(discovered)
    return set(discovered)


def intel_memory_for_player(state, player_id):
    player = get_player(state, player_id)
    if not player:
        return {'stars': {}, 'carriers': {}, 'players': {}}
    player['intelMemory'] = normalize_player_intel_memory(player.get('intelMemory'))
    return player['intelMemory']


def remember_player_contact(state, memory, seen_player_id, source='scan'):
    if seen_player_id is None:
        return
    seen_player = get_player(state, seen_player_id)
    if not seen_player:
        return
    memory['players'][str(seen_player_id)] = {
        'playerId': seen_player_id,
        'name': seen_player.get('name') or ('Empire ' + str(seen_player_id + 1)),
        'color': seen_player.get('color') or '#ffffff',
        'lastSeenHour': state['clockHours'],
        'source': source,
    }


def next_intel_event_id(state):
    next_id = max(1, sanitize_whole_number(state.get('nextIntelEventId')) or 1)
    state['nextIntelEventId'] = next_id + 1
    return next_id


def classify_launch_size(ships):
    if ships >= 50:
        return 'Heavy launch'
    if ships >= 20:
        return 'Medium launch'
    return 'Light launch'


def estimate_launch_direction_for_viewer(state, viewer_id, from_star, to_star):
    if not from_star or not to_star:
        return 'Direction unclear'
    if to_star.get('ownerId') == viewer_id:
        return 'Heading toward your territory'
    viewer_stars = owned_stars_for(state, viewer_id)
    if not viewer_stars:
        return 'Direction unclear'
    nearest_from = min(distance_between_stars(from_star, star) for star in viewer_stars)
    nearest_to = min(distance_between_stars(to_star, star) for star in viewer_stars)
    if nearest_to + 24 < nearest_from:
        return 'Heading toward your border'
    if nearest_from + 24 < nearest_to:
        return 'Heading inward'
    return 'Direction unclear'


def visible_star_ids_for_player(state, player_id, visibility_data=None):
    if not is_dark_galaxy_active(state):
        return {star['id'] for star in state['stars']}
    data = visibility_data or compute_visibility_data(state, player_id)
    return {int(star_id) for star_id, is_visible in data['visible'].items() if is_visible}


def record_launch_alerts_for_carrier_departure(state, carrier, from_star, to_star):
    owner_id = carrier.get('ownerId')
    all_visible_star_ids = {star['id'] for star in state['stars']}
    dark_active = is_dark_galaxy_active(state)
    for viewer_id, viewer in enumerate(state.get('players') or []):
        if viewer_id == owner_id or viewer.get('defeated'):
            continue
        focused = intel_focus_target_id_for_player(state, viewer_id) == owner_id
        visible_star_ids = all_visible_star_ids if not dark_active else visible_star_ids_for_player(state, viewer_id)
        origin_visible = from_star['id'] in visible_star_ids if from_star else False
        destination_visible = to_star['id'] in visible_star_ids if to_star else False
        if not (focused or origin_visible or destination_visible):
            continue
        confidence = 'Confirmed' if origin_visible else 'Probable' if (focused or destination_visible) else 'Rumor'
        memory = intel_memory_for_player(state, viewer_id)
        remember_player_contact(state, memory, owner_id, 'signal')
        memory.setdefault('launchAlerts', []).insert(0, {
            'id': next_intel_event_id(state),
            'hour': state['clockHours'],
            'ownerId': owner_id,
            'sourceLabel': from_star['name'] if origin_visible and from_star else 'Unknown origin',
            'sizeLabel': classify_launch_size(carrier.get('ships', 0)),
            'directionLabel': estimate_launch_direction_for_viewer(state, viewer_id, from_star, to_star),
            'confidence': confidence,
        })
        del memory['launchAlerts'][MAX_LAUNCH_ALERTS:]


def build_recon_report(state, actor_id, target_star):
    actor = get_player(state, actor_id)
    actor_weapons = sanitize_whole_number((actor.get('tech') or {}).get('weapons', 0))
    nearby_stars = [star for star in state['stars'] if distance_between_stars(star, target_star) <= INTEL_RECON_RADIUS]
    nearby_carriers = [carrier for carrier in state['carriers'] if distance_to_point(carrier_world_position(state, carrier), target_star) <= INTEL_RECON_RADIUS]
    threat_by_owner = {}
    industry_by_owner = {}
    traffic_labels = []

    for star in nearby_stars:
        owner_id = star.get('ownerId')
        if owner_id is None or owner_id == actor_id or relation_between(state, actor_id, owner_id) == 'alliance':
            continue
        threat_by_owner[owner_id] = threat_by_owner.get(owner_id, 0) + sanitize_whole_number(star.get('ships'))
        industry_by_owner[owner_id] = industry_by_owner.get(owner_id, 0) + sanitize_whole_number(star.get('industry'))

    for carrier in nearby_carriers:
        owner_id = carrier.get('ownerId')
        if owner_id is None or owner_id == actor_id or relation_between(state, actor_id, owner_id) == 'alliance':
            continue
        threat_by_owner[owner_id] = threat_by_owner.get(owner_id, 0) + sanitize_whole_number(carrier.get('ships'))
        if carrier.get('transit'):
            from_star = get_star(state, carrier['transit'].get('fromStarId'))
            to_star = get_star(state, carrier['transit'].get('toStarId'))
            traffic_labels.append(estimate_launch_direction_for_viewer(state, actor_id, from_star, to_star))

    total_threat = sum(threat_by_owner.values())
    total_industry = sum(industry_by_owner.values())
    if total_threat <= 0:
        fleet_label = 'No major fleet concentration detected'
    elif total_threat < 40:
        fleet_label = 'Low fleet presence detected'
    elif total_threat < 120:
        fleet_label = 'Moderate fleet presence detected'
    else:
        fleet_label = 'Heavy fleet presence detected'

    if total_industry <= 0:
        industry_label = 'No major industrial buildup detected'
    elif total_industry < 12:
        industry_label = 'Industrial buildup likely'
    else:
        industry_label = 'Strong industrial buildup likely'

    if 'Heading toward your territory' in traffic_labels:
        traffic_label = 'Carrier traffic detected toward your territory'
    elif 'Heading toward your border' in traffic_labels:
        traffic_label = 'Carrier traffic detected toward your border'
    elif 'Heading inward' in traffic_labels:
        traffic_label = 'Carrier traffic detected heading inward'
    elif traffic_labels:
        traffic_label = 'Carrier traffic detected, direction unclear'
    else:
        traffic_label = 'No unusual carrier traffic detected'

    max_enemy_weapons = 0
    for owner_id in threat_by_owner.keys():
        enemy = get_player(state, owner_id)
        if not enemy:
            continue
        max_enemy_weapons = max(max_enemy_weapons, sanitize_whole_number((enemy.get('tech') or {}).get('weapons', 0)))
    if max_enemy_weapons >= actor_weapons + 2:
        weapons_label = 'Weapons tech likely above yours'
    elif max_enemy_weapons == actor_weapons and threat_by_owner:
        weapons_label = 'Weapons tech likely near parity'
    else:
        weapons_label = 'No clear weapons edge detected'

    dominant_owner_id = None
    if threat_by_owner:
        dominant_owner_id = max(threat_by_owner, key=lambda owner_id: threat_by_owner[owner_id])

    return {
        'id': next_intel_event_id(state),
        'hour': state['clockHours'],
        'targetStarId': target_star['id'],
        'targetStarName': target_star['name'],
        'dominantOwnerId': dominant_owner_id,
        'fleetLabel': fleet_label,
        'industryLabel': industry_label,
        'trafficLabel': traffic_label,
        'weaponsLabel': weapons_label,
        'confidence': 'Probable',
    }


def run_intel_recon(state, actor_id, target_star_id):
    actor = get_player(state, actor_id)
    if not actor:
        raise CommandError('Unknown empire.')
    target_star = get_star(state, target_star_id)
    if not target_star:
        raise CommandError('Unknown recon target.')
    ready_hour = sanitize_whole_number(actor.get('intelReconReadyHour'))
    if state['clockHours'] < ready_hour:
        raise CommandError('Recon sweep recharging for ' + str(ready_hour - state['clockHours']) + 'h.')
    if actor.get('credits', 0) < INTEL_RECON_COST:
        raise CommandError('Recon sweep costs ' + str(INTEL_RECON_COST) + ' credits.')
    visible_star_ids = visible_star_ids_for_player(state, actor_id)
    if target_star_id not in visible_star_ids:
        raise CommandError('Recon sweeps require a currently visible star.')

    actor['credits'] -= INTEL_RECON_COST
    actor['intelReconReadyHour'] = state['clockHours'] + INTEL_RECON_COOLDOWN_HOURS
    report = build_recon_report(state, actor_id, target_star)
    memory = intel_memory_for_player(state, actor_id)
    memory.setdefault('reports', []).insert(0, report)
    del memory['reports'][MAX_INTEL_REPORTS:]
    remember_player_contact(state, memory, report.get('dominantOwnerId'), 'recon')
    push_message(state, actor['name'] + ' ran a recon sweep around ' + target_star['name'] + '.')
    return report


def build_tech_estimates_for_player(state, viewer_id, target_id):
    target = get_player(state, target_id)
    if not target:
        return {}, None, False
    allied = viewer_id == target_id or relation_between(state, viewer_id, target_id) == 'alliance'
    focused = intel_focus_target_id_for_player(state, viewer_id) == target_id
    confidence = 'confirmed' if allied else 'probable' if focused else 'rumor'
    estimates = {}
    for tech_id in enabled_tech_ids_for_settings(settings_for_state(state)):
        actual = sanitize_whole_number((target.get('tech') or {}).get(tech_id, 0))
        if confidence == 'confirmed':
            low = actual
            high = actual
        elif confidence == 'probable':
            low = max(0, actual - 1)
            high = max(low, actual)
        else:
            low = max(0, actual - 2)
            high = max(low, actual + 1)
        estimates[tech_id] = {
            'low': low,
            'high': high,
            'confidence': confidence,
        }
    research_focus = None
    if target.get('researchFocus') and (allied or focused):
        research_focus = {
            'techId': target['researchFocus'],
            'confidence': 'confirmed' if allied else 'probable',
        }
    return estimates, research_focus, focused


def update_intel_memory_for_player(state, player_id, visibility_data=None):
    memory = intel_memory_for_player(state, player_id)
    dark_active = is_dark_galaxy_active(state)
    data = visibility_data or (compute_visibility_data(state, player_id) if dark_active else None)
    if dark_active:
        visible_star_ids = {int(star_id) for star_id, is_visible in data['visible'].items() if is_visible}
        visible_carriers = [
            carrier for carrier in state['carriers']
            if is_carrier_visible_to_player(state, carrier, player_id, data)
        ]
    else:
        visible_star_ids = {star['id'] for star in state['stars']}
        visible_carriers = list(state['carriers'])

    for star in state['stars']:
        if star['id'] not in visible_star_ids:
            continue
        memory['stars'][str(star['id'])] = {
            'starId': star['id'],
            'name': star['name'],
            'ownerId': star.get('ownerId'),
            'invaderOwnerId': star.get('invaderOwnerId'),
            'ships': sanitize_whole_number(star.get('ships')),
            'economy': sanitize_whole_number(star.get('economy')),
            'industry': sanitize_whole_number(star.get('industry')),
            'science': sanitize_whole_number(star.get('science')),
            'naturalResources': sanitize_whole_number(star.get('naturalResources')),
            'gate': bool(star.get('gate')),
            'terrainRegionIds': [sanitize_whole_number(region_id) for region_id in (star.get('terrainRegionIds') or [])],
            'lastSeenHour': state['clockHours'],
        }
        remember_player_contact(state, memory, star.get('ownerId'), 'star')
        remember_player_contact(state, memory, star.get('invaderOwnerId'), 'battle')

    visible_carrier_ids = set()
    for carrier in visible_carriers:
        visible_carrier_ids.add(carrier['id'])
        transit = carrier.get('transit') or None
        memory['carriers'][str(carrier['id'])] = {
            'carrierId': carrier['id'],
            'name': carrier.get('name') or ('Carrier ' + str(carrier['id'])),
            'ownerId': carrier.get('ownerId'),
            'ships': sanitize_whole_number(carrier.get('ships')),
            'dockedStarId': carrier.get('dockedStarId'),
            'transit': {
                'fromStarId': transit.get('fromStarId'),
                'toStarId': transit.get('toStarId'),
                'hoursRemaining': sanitize_whole_number(transit.get('hoursRemaining')),
            } if transit else None,
            'lastSeenHour': state['clockHours'],
        }
        remember_player_contact(state, memory, carrier.get('ownerId'), 'carrier')

    focus_target_id = intel_focus_target_id_for_player(state, player_id)
    for raw_player_id, entry in list((memory.get('players') or {}).items()):
        seen_player_id = sanitize_whole_number(raw_player_id)
        estimates, research_focus, focused = build_tech_estimates_for_player(state, player_id, seen_player_id)
        if not estimates and research_focus is None and not focused:
            continue
        entry['focused'] = focused
        entry['techEstimates'] = estimates
        entry['researchFocusEstimate'] = research_focus

    return {
        'visibleStarIds': visible_star_ids,
        'visibleCarrierIds': visible_carrier_ids,
        'focusTargetId': focus_target_id,
        'memory': memory,
    }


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
    base_range = scanning_range(player)
    terrain_regions = state.get('terrainRegions') or []
    for source in data['scanSources']:
        source_star = get_star(state, source.get('starId')) if source.get('starId') is not None else None
        max_range = base_range * scan_source_range_multiplier(terrain_regions, source_star)
        if distance_to_point(source, point) > max_range:
            continue
        effective_range = effective_scan_range_for_pair(base_range, terrain_regions, source, point, source_star)
        if distance_to_point(source, point) <= effective_range:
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
    terrain_multiplier = travel_time_multiplier_for_segment(state.get('terrainRegions') or [], from_star, to_star)
    duration = distance_between_stars(from_star, to_star) / speed
    return max(1, int(math.ceil(duration * terrain_multiplier)))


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
    return first_id is not None and second_id is not None and relation_between(state, first_id, second_id) == 'alliance'


def is_hostile(state, first_id, second_id):
    if second_id is None:
        return True
    return relation_between(state, first_id, second_id) == 'war'


def can_upgrade_star(player, star, field):
    return star['ownerId'] == player['id']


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
    base_range = scanning_range(actor)
    terrain_regions = state.get('terrainRegions') or []
    for owned_star in owned_stars_for(state, actor_id):
        max_range = base_range * scan_source_range_multiplier(terrain_regions, owned_star)
        for target_star in target_stars:
            if distance_between_stars(owned_star, target_star) > max_range:
                continue
            effective_range = effective_scan_range_for_pair(base_range, terrain_regions, owned_star, target_star, owned_star)
            if distance_between_stars(owned_star, target_star) <= effective_range:
                return True
    for carrier in carriers_for_owner(state, actor_id):
        point = carrier_world_position(state, carrier)
        for target_star in target_stars:
            if distance_to_point(target_star, point) > base_range:
                continue
            effective_range = effective_scan_range_for_pair(base_range, terrain_regions, point, target_star, None)
            if distance_to_point(target_star, point) <= effective_range:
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
    first_player.setdefault('trust', {})
    second_player.setdefault('trust', {})
    first_player['trust'][second_id] = clamp(trust_between(state, first_id, second_id) + delta, 0, 1)
    second_player['trust'][first_id] = clamp(trust_between(state, second_id, first_id) + delta * 0.72, 0, 1)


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
    origin_star = get_star(state, origin_id)
    destination_star = get_star(state, destination_id)
    carrier['route'].pop(0)
    eta = travel_hours(state, carrier['ownerId'], origin_id, destination_id)
    carrier['transit'] = {'fromStarId': origin_id, 'toStarId': destination_id, 'totalHours': eta, 'hoursRemaining': eta, 'order': get_waypoint_order(waypoint), 'finalTickDistance': distance_between_stars(origin_star, destination_star) / eta}
    carrier['dockedStarId'] = None
    carrier['launchQueued'] = False
    carrier['resumeRouteAfterCombat'] = False
    record_launch_alerts_for_carrier_departure(state, carrier, origin_star, destination_star)
    push_message(state, carrier['name'] + ' launched for ' + destination_star['name'] + '.')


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


def set_intel_focus(state, actor_id, target_id):
    actor = get_player(state, actor_id)
    if not actor:
        raise CommandError('Unknown empire.')
    normalized = sanitize_intel_focus_target(target_id, actor_id, len(state.get('players') or []))
    if normalized is None:
        raise CommandError('Choose another empire for intelligence focus.')
    target = get_player(state, normalized)
    if not target or target.get('defeated'):
        raise CommandError('That empire cannot be tracked right now.')
    current_target = sanitize_intel_focus_target(actor.get('intelFocusTargetId'), actor_id, len(state.get('players') or []))
    if current_target == normalized:
        return
    ready_hour = sanitize_whole_number(actor.get('intelFocusReadyHour'))
    if state['clockHours'] < ready_hour:
        raise CommandError('Intel focus retasking recharging for ' + str(ready_hour - state['clockHours']) + 'h.')
    actor['intelFocusTargetId'] = normalized
    actor['intelFocusReadyHour'] = state['clockHours'] + INTEL_FOCUS_CHANGE_COOLDOWN_HOURS


def clear_intel_focus(state, actor_id):
    actor = get_player(state, actor_id)
    if not actor:
        raise CommandError('Unknown empire.')
    current_target = sanitize_intel_focus_target(actor.get('intelFocusTargetId'), actor_id, len(state.get('players') or []))
    if current_target is None:
        return
    ready_hour = sanitize_whole_number(actor.get('intelFocusReadyHour'))
    if state['clockHours'] < ready_hour:
        raise CommandError('Intel focus retasking recharging for ' + str(ready_hour - state['clockHours']) + 'h.')
    actor['intelFocusTargetId'] = None
    actor['intelFocusReadyHour'] = state['clockHours'] + INTEL_FOCUS_CHANGE_COOLDOWN_HOURS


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
    if relation_between(state, actor_id, target_id) == 'alliance':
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
    trust = trust_between(state, actor_id, ai_id)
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
    if relation_between(state, actor_id, target_id) != 'alliance':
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
        relation = relation_between(state, ai['id'], index)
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
    if command == 'set_intel_focus':
        set_intel_focus(state, actor_id, int(payload['targetId']))
        return
    if command == 'clear_intel_focus':
        clear_intel_focus(state, actor_id)
        return
    if command == 'run_intel_recon':
        run_intel_recon(state, actor_id, int(payload['starId']))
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
