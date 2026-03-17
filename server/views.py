import copy

from .game_logic import (
    compute_visibility_data,
    discover_terrain_region_ids_for_player,
    get_scan_sharing_config,
    is_carrier_visible_to_player,
    is_dark_galaxy_active,
    normalize_scan_sharing_config,
)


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
    visible_terrain_region_ids = discover_terrain_region_ids_for_player(state, viewer_player_id, viewer_visibility)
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
        player['terrainDiscoveries'] = sorted(visible_terrain_region_ids) if old_id == viewer_player_id else []
        snapshot['players'].append(player)
    allowed_terrain_region_ids = set(visible_terrain_region_ids)
    for star in snapshot['stars']:
        star['ownerId'] = remap_owner_id(star['ownerId'], old_to_new)
        star['invaderOwnerId'] = remap_owner_id(star['invaderOwnerId'], old_to_new)
        star['terrainRegionIds'] = [region_id for region_id in star.get('terrainRegionIds', []) if region_id in allowed_terrain_region_ids]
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
    snapshot['terrainRegions'] = [
        region for region in snapshot.get('terrainRegions', [])
        if region.get('id') in allowed_terrain_region_ids
    ]
    snapshot['selection'] = None
    snapshot['visibility'] = {}
    return snapshot
