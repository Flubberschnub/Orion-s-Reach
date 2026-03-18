import math
import time

from .common import clamp, distance_between_stars, hsl_to_hex, make_message, sanitize_natural_resources, sanitize_whole_number, seeded_random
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
    galaxy_profile_for_settings,
    galaxy_scale_for_players,
    generate_natural_resources,
    is_tech_enabled_in_settings,
    sanitize_game_settings,
    sanitize_player_count,
    settings_for_state,
)


MAP_ARCHETYPES = ('ring', 'twin_core', 'archipelago')
TERRAIN_REGION_TYPES = ('nebula', 'warp_current', 'sparse_void')
TERRAIN_SEGMENT_SAMPLE_COUNT = 9
NEBULA_SCAN_PENALTY = 0.35
WARP_CURRENT_FULL_TRAVEL_MULTIPLIER = 0.75
WARP_CURRENT_PARTIAL_TRAVEL_MULTIPLIER = 0.9
SPARSE_VOID_SOURCE_SCAN_BONUS = 0.12
SPARSE_VOID_RESOURCE_PENALTY = 2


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


def resolve_map_archetype(rng, settings):
    requested = settings.get('mapArchetype', 'random')
    if requested in MAP_ARCHETYPES:
        return requested
    return MAP_ARCHETYPES[int(math.floor(rng() * len(MAP_ARCHETYPES))) % len(MAP_ARCHETYPES)]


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
        'terrainDiscoveries': [],
        'intelFocusTargetId': None,
        'intelFocusReadyHour': 0,
        'intelReconReadyHour': 0,
        'intelMemory': {
            'stars': {},
            'carriers': {},
            'players': {},
            'reports': [],
            'launchAlerts': [],
        },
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


def _distance_multiplier(settings):
    return DISTANCE_SETTING_MULTIPLIERS[settings['startingDistance']]


def ring_homeworld_anchor(index, player_count, scale, settings):
    angle = -math.pi / 2 + (math.tau * index / player_count)
    radial_variation = 1 + ((index % 3) - 1) * 0.06
    distance_multiplier = _distance_multiplier(settings)
    return {
        'x': math.cos(angle) * 470 * scale * radial_variation * distance_multiplier,
        'z': math.sin(angle) * 320 * scale * radial_variation * distance_multiplier,
    }


def twin_core_homeworld_anchor(index, player_count, scale, settings):
    cluster_index = index % 2
    slot = index // 2
    total_in_cluster = (player_count + 1) // 2 if cluster_index == 0 else player_count // 2
    angle = -math.pi / 2 + (math.tau * slot / max(1, total_in_cluster))
    distance_multiplier = _distance_multiplier(settings)
    center_x = (-1 if cluster_index == 0 else 1) * 320 * scale * distance_multiplier
    orbit_x = 120 * scale * distance_multiplier
    orbit_z = 230 * scale * distance_multiplier
    return {
        'x': center_x + math.cos(angle) * orbit_x,
        'z': math.sin(angle) * orbit_z,
    }


def archipelago_cluster_centers(player_count, scale, settings):
    cluster_count = int(clamp(math.ceil(player_count / 3.0), 3, 5))
    distance_multiplier = _distance_multiplier(settings)
    radius_x = 430 * scale * distance_multiplier
    radius_z = 300 * scale * distance_multiplier
    centers = []
    for cluster_index in range(cluster_count):
        angle = -math.pi / 2 + (math.tau * cluster_index / cluster_count)
        radial_variation = 0.84 + (cluster_index % 3) * 0.1
        centers.append({
            'x': math.cos(angle) * radius_x * radial_variation,
            'z': math.sin(angle) * radius_z * radial_variation,
        })
    return centers


def archipelago_homeworld_anchor(index, player_count, scale, settings, cluster_centers):
    cluster_count = len(cluster_centers)
    cluster_index = index % cluster_count
    slot = index // cluster_count
    total_in_cluster = ((player_count - 1 - cluster_index) // cluster_count) + 1 if cluster_index < player_count else 1
    angle = -math.pi / 2 + (math.tau * slot / max(1, total_in_cluster))
    distance_multiplier = _distance_multiplier(settings)
    center = cluster_centers[cluster_index]
    local_radius = 92 * scale * distance_multiplier
    return {
        'x': center['x'] + math.cos(angle) * local_radius,
        'z': center['z'] + math.sin(angle) * local_radius * 0.85,
    }


def homeworld_anchor(index, player_count, scale, settings, archetype, cluster_centers=None):
    if archetype == 'twin_core':
        return twin_core_homeworld_anchor(index, player_count, scale, settings)
    if archetype == 'archipelago':
        return archipelago_homeworld_anchor(index, player_count, scale, settings, cluster_centers or archipelago_cluster_centers(player_count, scale, settings))
    return ring_homeworld_anchor(index, player_count, scale, settings)


def sample_random_position(rng, width, height, depth):
    return {
        'x': (rng() - 0.5) * width,
        'y': (rng() - 0.5) * height,
        'z': (rng() - 0.5) * depth,
    }


def sample_ring_position(rng, scale, height):
    angle = rng() * math.tau
    radial = 0.72 + rng() * 0.5
    return {
        'x': math.cos(angle) * 560 * scale * radial,
        'y': (rng() - 0.5) * min(64, height * 0.35),
        'z': math.sin(angle) * 395 * scale * radial,
    }


def sample_twin_core_position(rng, scale, height):
    roll = rng()
    if roll < 0.4:
        center_x = -360 * scale
        x_span = 320 * scale
        z_span = 380 * scale
    elif roll < 0.8:
        center_x = 360 * scale
        x_span = 320 * scale
        z_span = 380 * scale
    else:
        center_x = 0
        x_span = 280 * scale
        z_span = 240 * scale
    return {
        'x': center_x + (rng() - 0.5) * x_span,
        'y': (rng() - 0.5) * min(64, height * 0.35),
        'z': (rng() - 0.5) * z_span,
    }


def sample_archipelago_position(rng, scale, height, cluster_centers):
    if cluster_centers and rng() < 0.9:
        center = cluster_centers[int(math.floor(rng() * len(cluster_centers))) % len(cluster_centers)]
        return {
            'x': center['x'] + (rng() - 0.5) * 180 * scale,
            'y': (rng() - 0.5) * min(64, height * 0.35),
            'z': center['z'] + (rng() - 0.5) * 165 * scale,
        }
    return sample_random_position(rng, 920 * scale, height, 720 * scale)


def sample_star_position(rng, archetype, scale, height, width, depth, cluster_centers=None):
    if archetype == 'ring':
        return sample_ring_position(rng, scale, height)
    if archetype == 'twin_core':
        return sample_twin_core_position(rng, scale, height)
    if archetype == 'archipelago':
        return sample_archipelago_position(rng, scale, height, cluster_centers or [])
    return sample_random_position(rng, width, height, depth)



def point_in_terrain_region(point, region):
    radius_x = max(1.0, float(region.get('radiusX', 1) or 1))
    radius_z = max(1.0, float(region.get('radiusZ', 1) or 1))
    angle = float(region.get('angle', 0) or 0)
    dx = float(point.get('x', 0) or 0) - float(region.get('x', 0) or 0)
    dz = float(point.get('z', 0) or 0) - float(region.get('z', 0) or 0)
    cos_angle = math.cos(-angle)
    sin_angle = math.sin(-angle)
    local_x = dx * cos_angle - dz * sin_angle
    local_z = dx * sin_angle + dz * cos_angle
    return (local_x * local_x) / (radius_x * radius_x) + (local_z * local_z) / (radius_z * radius_z) <= 1.0


def terrain_region_star_ids(stars, region):
    return [star['id'] for star in stars if point_in_terrain_region(star, region)]


def star_terrain_region_ids(star):
    region_ids = []
    for region_id in (star.get('terrainRegionIds') or []):
        normalized = sanitize_whole_number(region_id)
        if normalized >= 0:
            region_ids.append(normalized)
    return region_ids


def terrain_regions_for_star(regions, star, terrain_type=None):
    star_region_ids = set(star_terrain_region_ids(star))
    if not star_region_ids:
        return []
    matches = []
    for region in regions or []:
        region_id = sanitize_whole_number(region.get('id')) if region.get('id') is not None else -1
        if region_id < 0 or region_id not in star_region_ids:
            continue
        if terrain_type and region.get('type') != terrain_type:
            continue
        matches.append(region)
    return matches


def star_has_terrain_type(regions, star, terrain_type):
    return bool(terrain_regions_for_star(regions, star, terrain_type))


def terrain_segment_overlap_ratio(region, start_point, end_point, samples=TERRAIN_SEGMENT_SAMPLE_COUNT):
    sample_count = max(2, int(samples))
    inside_count = 0
    for index in range(sample_count):
        ratio = index / (sample_count - 1)
        point = {
            'x': start_point['x'] + (end_point['x'] - start_point['x']) * ratio,
            'y': start_point.get('y', 0) + (end_point.get('y', 0) - start_point.get('y', 0)) * ratio,
            'z': start_point['z'] + (end_point['z'] - start_point['z']) * ratio,
        }
        if point_in_terrain_region(point, region):
            inside_count += 1
    return inside_count / sample_count


def terrain_overlap_ratio_for_type(regions, terrain_type, start_point, end_point, samples=TERRAIN_SEGMENT_SAMPLE_COUNT):
    best = 0.0
    for region in regions or []:
        if region.get('type') != terrain_type:
            continue
        best = max(best, terrain_segment_overlap_ratio(region, start_point, end_point, samples))
    return best


def scan_range_multiplier_for_path(regions, source_point, target_point):
    overlap = terrain_overlap_ratio_for_type(regions, 'nebula', source_point, target_point)
    return clamp(1 - overlap * NEBULA_SCAN_PENALTY, 0.45, 1.0)


def scan_source_range_multiplier(regions, source_star=None):
    if source_star and star_has_terrain_type(regions, source_star, 'sparse_void'):
        return 1 + SPARSE_VOID_SOURCE_SCAN_BONUS
    return 1.0


def travel_time_multiplier_for_segment(regions, from_star, to_star):
    if not from_star or not to_star:
        return 1.0
    overlap = terrain_overlap_ratio_for_type(regions, 'warp_current', from_star, to_star)
    if overlap <= 0:
        return 1.0
    from_regions = {region['id'] for region in terrain_regions_for_star(regions, from_star, 'warp_current')}
    to_regions = {region['id'] for region in terrain_regions_for_star(regions, to_star, 'warp_current')}
    if from_regions.intersection(to_regions) and overlap >= 0.55:
        return WARP_CURRENT_FULL_TRAVEL_MULTIPLIER
    if overlap >= 0.18 or from_regions or to_regions:
        return WARP_CURRENT_PARTIAL_TRAVEL_MULTIPLIER
    return 1.0


def apply_terrain_star_modifiers(state):
    regions = state.get('terrainRegions') or []
    if not regions:
        return
    for star in state['stars']:
        if star.get('homeworld'):
            continue
        if star_has_terrain_type(regions, star, 'sparse_void'):
            base_resources = sanitize_natural_resources(star.get('naturalResources'), state.get('seed', 0), star)
            star['naturalResources'] = int(clamp(base_resources - SPARSE_VOID_RESOURCE_PENALTY, 3, 25))


def random_star(stars, rng):
    return stars[int(math.floor(rng() * len(stars))) % len(stars)] if stars else None


def furthest_star_from(stars, origin):
    if not stars:
        return None
    return max(stars, key=lambda star: (star['x'] - origin['x']) ** 2 + (star['z'] - origin['z']) ** 2)


def terrain_region_label(region_type):
    return {
        'nebula': 'Nebula',
        'warp_current': 'Warp Current',
        'sparse_void': 'Sparse Void',
    }.get(region_type, region_type.replace('_', ' ').title())


def build_terrain_region(rng, stars, scale, region_type, region_id, target_ratio=None):
    if not stars:
        return None
    target_ratio = target_ratio if target_ratio is not None else {
        'nebula': 0.22,
        'warp_current': 0.18,
        'sparse_void': 0.16,
    }.get(region_type, 0.2)
    min_cover = max(3, int(round(len(stars) * 0.08)))
    max_cover = max(min_cover + 1, int(round(len(stars) * 0.42)))
    best_region = None
    best_score = float('inf')
    target_cover = max(min_cover, int(round(len(stars) * target_ratio)))

    for _ in range(18):
        if region_type == 'nebula':
            anchor = random_star(stars, rng)
            region = {
                'id': region_id,
                'type': region_type,
                'label': terrain_region_label(region_type),
                'x': anchor['x'] + (rng() - 0.5) * 110 * scale,
                'y': 0,
                'z': anchor['z'] + (rng() - 0.5) * 110 * scale,
                'radiusX': (210 + rng() * 90) * scale,
                'radiusZ': (165 + rng() * 70) * scale,
                'angle': rng() * math.pi,
            }
        elif region_type == 'warp_current':
            start = random_star(stars, rng)
            finish = furthest_star_from(stars, start)
            span = distance_between_stars(start, finish)
            region = {
                'id': region_id,
                'type': region_type,
                'label': terrain_region_label(region_type),
                'x': (start['x'] + finish['x']) * 0.5 + (rng() - 0.5) * 60 * scale,
                'y': 0,
                'z': (start['z'] + finish['z']) * 0.5 + (rng() - 0.5) * 60 * scale,
                'radiusX': max(240 * scale, min(560 * scale, span * 0.52)),
                'radiusZ': (74 + rng() * 34) * scale,
                'angle': math.atan2(finish['z'] - start['z'], finish['x'] - start['x']),
            }
        else:
            outer = furthest_star_from(stars, {'x': 0, 'z': 0})
            angle = math.atan2(outer['z'], outer['x']) + (rng() - 0.5) * 0.65
            distance = math.sqrt(outer['x'] * outer['x'] + outer['z'] * outer['z']) * (0.72 + rng() * 0.18)
            region = {
                'id': region_id,
                'type': region_type,
                'label': terrain_region_label(region_type),
                'x': math.cos(angle) * distance,
                'y': 0,
                'z': math.sin(angle) * distance,
                'radiusX': (220 + rng() * 80) * scale,
                'radiusZ': (170 + rng() * 55) * scale,
                'angle': angle + math.pi / 2,
            }

        region['starIds'] = terrain_region_star_ids(stars, region)
        cover = len(region['starIds'])
        score = abs(cover - target_cover)
        if cover < min_cover:
            score += (min_cover - cover) * 4
        if cover > max_cover:
            score += (cover - max_cover) * 4
        if score < best_score:
            best_score = score
            best_region = region
        if min_cover <= cover <= max_cover:
            return region
    return best_region


def generate_terrain_regions(rng, stars, player_count, settings=None, archetype='ring'):
    if not stars:
        return []
    settings = sanitize_game_settings(settings, player_count)
    profile = galaxy_profile_for_settings(settings)
    scale = galaxy_scale_for_players(player_count, len(stars))
    preferred_types = profile.get('terrainOrder') or {
        'ring': ['warp_current', 'nebula', 'sparse_void'],
        'twin_core': ['nebula', 'warp_current', 'sparse_void'],
        'archipelago': ['sparse_void', 'nebula', 'warp_current'],
    }.get(archetype, list(TERRAIN_REGION_TYPES))
    region_count = int(profile.get('terrainCount') or (2 if player_count <= 4 else 3))
    terrain_ratios = profile.get('terrainRatios') or {}
    regions = []
    for region_id, region_type in enumerate(preferred_types[:region_count]):
        region = build_terrain_region(rng, stars, scale, region_type, region_id, terrain_ratios.get(region_type))
        if region:
            regions.append(region)

    region_ids_by_star = {star['id']: [] for star in stars}
    for region in regions:
        for star_id in region.get('starIds', []):
            region_ids_by_star.setdefault(star_id, []).append(region['id'])
    for star in stars:
        star['terrainRegionIds'] = region_ids_by_star.get(star['id'], [])
    return regions


def nearest_star_distance(stars, x, y, z):
    if not stars:
        return float('inf')
    best = float('inf')
    for star in stars:
        distance = math.sqrt((star['x'] - x) ** 2 + (star['y'] - y) ** 2 + (star['z'] - z) ** 2)
        if distance < best:
            best = distance
    return best


def choose_star_position(rng, stars, archetype, scale, height, width, depth, min_distance, cluster_centers=None):
    best_point = None
    best_spacing = -1
    spacing_goal = min_distance
    total_attempts = 360
    for attempt in range(total_attempts):
        if attempt < 240:
            point = sample_star_position(rng, archetype, scale, height, width, depth, cluster_centers)
        else:
            point = sample_random_position(rng, width * 1.18, height, depth * 1.18)
        spacing = nearest_star_distance(stars, point['x'], point['y'], point['z'])
        if spacing > best_spacing:
            best_spacing = spacing
            best_point = point
        if spacing >= spacing_goal:
            return point
        if attempt in (90, 180, 270):
            spacing_goal = max(64, spacing_goal * 0.92)
    return best_point or sample_random_position(rng, width, height, depth)


def generate_stars(rng, player_count, total_stars=None, settings=None, archetype=None):
    settings = sanitize_game_settings(settings, player_count)
    player_count = settings['playerCount']
    target_stars = max(player_count, sanitize_whole_number(total_stars) or estimate_star_count(player_count, settings['starsPerPlayer']))
    resolved_archetype = archetype if archetype in MAP_ARCHETYPES else resolve_map_archetype(rng, settings)
    scale = galaxy_scale_for_players(player_count, target_stars)
    width = 1300 * scale
    height = 180 + (scale - 1) * 70
    depth = 1000 * scale
    spacing_modifier = {
        'ring': 0.84,
        'twin_core': 0.88,
        'archipelago': 0.9,
    }.get(resolved_archetype, 1.0)
    min_distance = max(74, 104 * math.sqrt(STARS_PER_PLAYER / max(1, settings['starsPerPlayer']))) * spacing_modifier
    stars = []
    cluster_centers = archipelago_cluster_centers(player_count, scale, settings) if resolved_archetype == 'archipelago' else None

    for index in range(player_count):
        anchor = homeworld_anchor(index, player_count, scale, settings, resolved_archetype, cluster_centers)
        stars.append(create_star_record(
            index,
            anchor['x'] + (rng() - 0.5) * 44,
            (rng() - 0.5) * min(56, height * 0.32),
            anchor['z'] + (rng() - 0.5) * 44,
            rng,
            settings,
        ))

    while len(stars) < target_stars:
        point = choose_star_position(rng, stars, resolved_archetype, scale, height, width, depth, min_distance, cluster_centers)
        stars.append(create_star_record(len(stars), point['x'], point['y'], point['z'], rng, settings))

    return stars, resolved_archetype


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
        'nextIntelEventId': 1,
        'players': [],
        'stars': [],
        'carriers': [],
        'wormholes': [],
        'terrainRegions': [],
        'visibility': {},
        'config': {
            'playerCount': player_count,
            'starCount': star_count,
            'settings': settings,
            'gameName': settings['gameName'],
            'description': settings['description'],
            'galaxyProfileResolved': settings.get('galaxyProfile', 'custom'),
            'mapArchetypeResolved': settings.get('mapArchetype', 'random'),
        },
    }
    for index in range(player_count):
        state['players'].append(create_player_record(index, settings))
    initialize_relations(state)
    state['stars'], state['config']['mapArchetypeResolved'] = generate_stars(rng, player_count, star_count, settings)
    state['config']['starCount'] = len(state['stars'])
    state['terrainRegions'] = generate_terrain_regions(rng, state['stars'], player_count, settings, state['config']['mapArchetypeResolved'])
    assign_homeworlds(state)
    apply_terrain_star_modifiers(state)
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
