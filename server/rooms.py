import queue
import threading
import time

from .common import sanitize_ticks_per_hour
from .config import HOST_ONLY_COMMANDS, REAL_MS_PER_GAME_HOUR
from .errors import CommandError
from .game_logic import advance_game_hour, apply_command, create_new_game, normalize_runtime_state, set_player_control, update_player_stats
from .settings import sanitize_game_settings
from .views import create_perspective_mapping, serialize_state_for_player


def sanitize_room_id(value):
    room_id = ''.join(ch for ch in (value or 'default') if ch.isalnum() or ch in {'-', '_'})
    return room_id or 'default'


def sanitize_name(value):
    value = (value or '').strip()
    return value[:32] or 'Commander'


def sanitize_password(value):
    return (value or '').strip()[:64]


def sanitize_empire_choice(value):
    if value is None or value == '':
        return None
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return None


ADMIN_EDITABLE_SETTINGS = {
    'gameName',
    'description',
    'autoStart',
    'formalAlliances',
    'allianceBreakDelayHours',
    'tradeScanning',
    'tradeCost',
    'darkGalaxy',
    'galaxyProfile',
    'mapArchetype',
    'gateBuild',
    'carrierCost',
    'experimentationEnabled',
    'terraformingEnabled',
}


def _serialize_timestamp(value):
    if hasattr(value, 'isoformat'):
        return value.isoformat()
    return value


class Room:
    def __init__(self, room_id, settings, password='', store=None, state=None, memberships=None, password_salt=None, password_hash=None):
        self.room_id = room_id
        self.lock = threading.Lock()
        self.store = store
        self.settings = sanitize_game_settings(settings)
        self.password = sanitize_password(password)
        self.password_salt = password_salt
        self.password_hash = password_hash
        self.player_count = self.settings['playerCount']
        self.state = normalize_runtime_state(state or create_new_game(int(time.time() * 1000), player_count=self.player_count, start_paused=True, settings=self.settings))
        self.memberships = memberships or {}
        self.participants = {}
        self.subscribers = {}
        self.seq = 0
        self.accumulator_ms = 0.0
        self.last_tick = time.monotonic()
        self._apply_assignments_locked()
        update_player_stats(self.state)

    @classmethod
    def from_persisted(cls, room_row, membership_rows, store=None):
        memberships = {}
        for row in membership_rows:
            memberships[row['client_token']] = {
                'token': row['client_token'],
                'name': row['display_name'],
                'userId': row['user_id'],
                'playerId': row['player_id'],
                'host': bool(row['is_host']),
            }
        return cls(
            room_row['room_id'],
            room_row['settings'],
            password=room_row.get('admin_password_plaintext') or '',
            store=store,
            state=room_row['state'],
            memberships=memberships,
            password_salt=room_row.get('password_salt'),
            password_hash=room_row.get('password_hash'),
        )

    def _has_protected_password(self):
        return bool(self.password or self.password_hash)

    def _password_matches(self, password):
        normalized = sanitize_password(password)
        if self.password:
            return normalized == self.password
        if self.password_hash or self.password_salt:
            if not self.store or not self.store.enabled:
                return False
            return self.store.verify_room_password({
                'password_salt': self.password_salt,
                'password_hash': self.password_hash,
            }, normalized)
        return True

    def _persist_locked(self):
        if self.store and self.store.enabled:
            self.store.save_room(self.room_id, self.settings, self.state)

    def _free_player_ids(self):
        taken = {membership['playerId'] for membership in self.memberships.values() if membership['playerId'] is not None}
        return [player_id for player_id in range(len(self.state['players'])) if player_id not in taken]

    def _occupied_slots_locked(self):
        return len([membership for membership in self.memberships.values() if membership['playerId'] is not None])

    def _maybe_auto_start_locked(self):
        if self.settings.get('autoStart') != 'full':
            return
        if self._occupied_slots_locked() < self.player_count:
            return
        if not self.state['running'] or not self.state['paused'] or self.state['clockHours'] > 0:
            return
        self.state['paused'] = False
        self.state['started'] = True
        self.state['messages'].insert(0, {'hour': self.state['clockHours'], 'text': 'All command slots are filled. Auto-start engaged.'})

    def describe_locked(self):
        return {
            'roomId': self.room_id,
            'gameName': self.settings.get('gameName') or self.room_id,
            'description': self.settings.get('description') or '',
            'protected': self._has_protected_password(),
            'playerCount': len(self.state['players']),
            'starCount': len(self.state['stars']),
            'occupiedSlots': self._occupied_slots_locked(),
            'openSlots': len(self._free_player_ids()),
            'paused': bool(self.state['paused']),
            'running': bool(self.state['running']),
            'settings': self.settings,
        }

    def describe(self):
        with self.lock:
            return self.describe_locked()

    def _host_name_locked(self):
        for membership in self.memberships.values():
            if membership.get('host'):
                return membership.get('name') or ''
        return ''

    def _player_asset_counts_locked(self):
        star_counts = {player['id']: 0 for player in self.state['players']}
        carrier_counts = {player['id']: 0 for player in self.state['players']}
        for star in self.state['stars']:
            owner = star.get('owner')
            if owner in star_counts:
                star_counts[owner] += 1
        for carrier in self.state['carriers']:
            owner = carrier.get('owner')
            if owner in carrier_counts:
                carrier_counts[owner] += 1
        return star_counts, carrier_counts

    def _password_state_locked(self):
        if self.password:
            return 'visible'
        if self.password_hash or self.password_salt:
            return 'legacy_hashed_only'
        return 'unset'

    def _access_detail_locked(self):
        password_state = self._password_state_locked()
        note = {
            'visible': 'Stored plaintext password is available to the admin console.',
            'legacy_hashed_only': 'This room predates admin password storage. The current password cannot be recovered unless it is reset or captured from a future successful join.',
            'unset': 'This room is not currently password protected.',
        }[password_state]
        return {
            'protected': self._has_protected_password(),
            'passwordState': password_state,
            'passwordVisible': password_state != 'legacy_hashed_only',
            'passwordValue': self.password if password_state != 'legacy_hashed_only' else '',
            'passwordNote': note,
        }

    def _apply_password_locked(self, password):
        normalized = sanitize_password(password)
        self.password = normalized
        if self.store and self.store.enabled:
            persisted = self.store.set_room_password(self.room_id, normalized)
            self.password = persisted.get('admin_password_plaintext') or ''
            self.password_salt = persisted.get('password_salt')
            self.password_hash = persisted.get('password_hash')
        else:
            self.password_salt = None
            self.password_hash = None

    def admin_summary_locked(self):
        summary = self.describe_locked()
        summary.update({
            'clockHours': int(self.state.get('clockHours', 0)),
            'speed': int(self.state.get('speed', 1)),
            'started': bool(self.state.get('started')),
            'seed': self.state.get('seed'),
            'hostName': self._host_name_locked(),
            'loaded': True,
            'connectedClients': len(self.participants),
            'subscriberCount': len(self.subscribers),
        })
        return summary

    def admin_summary(self):
        with self.lock:
            return self.admin_summary_locked()

    def admin_detail_locked(self):
        star_counts, carrier_counts = self._player_asset_counts_locked()
        memberships = []
        for membership in sorted(
            self.memberships.values(),
            key=lambda item: (item.get('playerId') is None, item.get('playerId') if item.get('playerId') is not None else 9999, item.get('name') or ''),
        ):
            memberships.append({
                'token': membership.get('token'),
                'name': membership.get('name') or '',
                'playerId': membership.get('playerId'),
                'host': bool(membership.get('host')),
                'userId': membership.get('userId'),
                'connected': membership.get('token') in self.participants,
            })
        players = []
        for player in self.state['players']:
            player_id = player['id']
            players.append({
                'id': player_id,
                'name': player.get('name') or ('Empire ' + str(player_id + 1)),
                'credits': int(player.get('credits', 0)),
                'stars': star_counts.get(player_id, 0),
                'carriers': carrier_counts.get(player_id, 0),
                'researchFocus': player.get('researchFocus') or '',
                'defeated': star_counts.get(player_id, 0) <= 0,
                'controlled': any(membership.get('playerId') == player_id for membership in self.memberships.values()),
            })
        return {
            'summary': self.admin_summary_locked(),
            'settings': self.settings,
            'players': players,
            'memberships': memberships,
            'access': self._access_detail_locked(),
            'messageCount': len(self.state.get('messages') or []),
            'bulletinCount': len(self.state.get('bulletins') or []),
            'mailThreadCount': len(self.state.get('mailThreads') or []),
        }

    def admin_detail(self):
        with self.lock:
            return self.admin_detail_locked()

    def admin_toggle_pause(self):
        with self.lock:
            self.state['paused'] = not self.state['paused']
            if not self.state['paused']:
                self.state['started'] = True
            self.accumulator_ms = 0.0
            self.last_tick = time.monotonic()
            update_player_stats(self.state)
            self._persist_locked()
            self.seq += 1
            self._broadcast_locked()
            return self.admin_summary_locked()

    def admin_set_speed(self, speed):
        with self.lock:
            self.state['speed'] = sanitize_ticks_per_hour(speed, self.state.get('speed', 1))
            self.state['paused'] = False
            self.state['started'] = True
            self.accumulator_ms = 0.0
            self.last_tick = time.monotonic()
            update_player_stats(self.state)
            self._persist_locked()
            self.seq += 1
            self._broadcast_locked()
            return self.admin_summary_locked()

    def admin_save_changes(self, changes=None, password=None, password_supplied=False):
        allowed_changes = {key: value for key, value in dict(changes or {}).items() if key in ADMIN_EDITABLE_SETTINGS}
        if not allowed_changes and not password_supplied:
            raise CommandError('No editable room changes were provided.')
        with self.lock:
            settings_changed = bool(allowed_changes)
            password_changed = bool(password_supplied)
            if settings_changed:
                merged = dict(self.settings)
                merged.update(allowed_changes)
                merged['playerCount'] = self.player_count
                self.settings = sanitize_game_settings(merged, self.player_count)
                self.settings['playerCount'] = self.player_count
                self.state.setdefault('config', {})
                self.state['config']['settings'] = dict(self.settings)
                self.state['config']['gameName'] = self.settings.get('gameName', '')
                self.state['config']['description'] = self.settings.get('description', '')
                self._maybe_auto_start_locked()
                update_player_stats(self.state)
            if password_changed:
                self._apply_password_locked(password)
            if settings_changed:
                self._persist_locked()
            self.seq += 1
            self._broadcast_locked()
            return self.admin_detail_locked()

    def admin_update_settings(self, changes):
        return self.admin_save_changes(changes=changes)

    def admin_update_password(self, password):
        return self.admin_save_changes(password=password, password_supplied=True)

    def _apply_assignments_locked(self):
        for player in self.state['players']:
            set_player_control(self.state, player['id'], False)
        for membership in self.memberships.values():
            if membership['playerId'] is not None:
                set_player_control(self.state, membership['playerId'], True)
                self.state['players'][membership['playerId']]['name'] = membership['name']

    def _snapshot_for_locked(self, participant):
        return {
            'type': 'snapshot',
            'seq': self.seq,
            'roomId': self.room_id,
            'host': participant['host'],
            'playerName': participant['name'],
            'config': self.describe_locked(),
            'state': serialize_state_for_player(self.state, participant['playerId']),
        }

    def _broadcast_locked(self):
        dead = []
        for subscriber_id, subscriber in self.subscribers.items():
            participant = self.participants.get(subscriber['token'])
            if not participant:
                dead.append(subscriber_id)
                continue
            subscriber['queue'].put(self._snapshot_for_locked(participant))
        for subscriber_id in dead:
            self.subscribers.pop(subscriber_id, None)

    def join(self, token, name, desired_empire=None, password=''):
        with self.lock:
            participant = self.participants.get(token)
            membership = self.memberships.get(token)
            normalized_password = sanitize_password(password)
            if participant is None and not self._password_matches(normalized_password):
                raise CommandError('Incorrect room password.')
            if participant is None and normalized_password and not self.password and (self.password_hash or self.password_salt):
                self._apply_password_locked(normalized_password)
            if membership is None:
                free_slots = self._free_player_ids()
                if desired_empire is not None and desired_empire in free_slots:
                    player_id = desired_empire
                elif free_slots:
                    player_id = free_slots[0]
                else:
                    raise CommandError('This room is full. Choose a different room code or create a larger room.')
                host = not any(existing['host'] for existing in self.memberships.values())
                membership = {
                    'token': token,
                    'name': name,
                    'playerId': player_id,
                    'host': host,
                }
            else:
                membership['name'] = name

            if self.store and self.store.enabled:
                persisted = self.store.upsert_membership(self.room_id, token, name, membership['playerId'], membership['host'])
                membership.update({
                    'token': persisted['token'],
                    'name': persisted['name'],
                    'userId': persisted['userId'],
                    'playerId': persisted['playerId'],
                    'host': persisted['host'],
                })

            self.memberships[token] = membership
            participant = {
                'token': token,
                'name': membership['name'],
                'playerId': membership['playerId'],
                'host': membership['host'],
                'userId': membership.get('userId'),
            }
            self.participants[token] = participant
            self._apply_assignments_locked()
            self._maybe_auto_start_locked()
            update_player_stats(self.state)
            self._persist_locked()
            self.seq += 1
            self._broadcast_locked()
            return self._snapshot_for_locked(participant)

    def add_subscriber(self, token):
        with self.lock:
            if token not in self.participants:
                raise CommandError('Join the room before opening the event stream.')
            subscriber = {
                'id': f'{token}:{time.time():.6f}',
                'token': token,
                'queue': queue.Queue(),
            }
            self.subscribers[subscriber['id']] = subscriber
            subscriber['queue'].put(self._snapshot_for_locked(self.participants[token]))
            return subscriber

    def remove_subscriber(self, subscriber):
        with self.lock:
            self.subscribers.pop(subscriber['id'], None)

    def _client_target_to_canonical(self, participant, target_id):
        order, _ = create_perspective_mapping(len(self.state['players']), participant['playerId'])
        return order[int(target_id)]

    def _canonicalize_payload_locked(self, participant, command, payload):
        normalized = dict(payload or {})
        if command in {'set_relation', 'set_intel_focus', 'request_alliance', 'send_credits', 'share_tech', 'set_scan_sharing'} and 'targetId' in normalized:
            normalized['targetId'] = self._client_target_to_canonical(participant, int(normalized['targetId']))
        if command == 'create_mail_thread' and 'participantIds' in normalized:
            normalized['participantIds'] = [self._client_target_to_canonical(participant, int(player_id)) for player_id in normalized.get('participantIds') or []]
        return normalized

    def handle_command(self, token, command, payload=None):
        with self.lock:
            participant = self.participants.get(token)
            if not participant:
                raise CommandError('Unknown multiplayer client.')
            if command in HOST_ONLY_COMMANDS and not participant['host']:
                raise CommandError('Only the room host can use that control.')
            if command == 'new_game':
                seed = int((payload or {}).get('seed') or time.time() * 1000)
                self.state = create_new_game(seed, player_count=self.player_count, start_paused=True, settings=self.settings)
                self.accumulator_ms = 0.0
                self.last_tick = time.monotonic()
                self._apply_assignments_locked()
                self._maybe_auto_start_locked()
                update_player_stats(self.state)
            else:
                actor_id = participant['playerId']
                normalized_payload = self._canonicalize_payload_locked(participant, command, payload)
                apply_command(self.state, actor_id, command, normalized_payload)
                if command == 'set_speed':
                    self.accumulator_ms = 0.0
                    self.last_tick = time.monotonic()
                update_player_stats(self.state)
            self._persist_locked()
            self.seq += 1
            self._broadcast_locked()
            return {'ok': True}

    def tick(self, now):
        with self.lock:
            delta_ms = (now - self.last_tick) * 1000.0
            self.last_tick = now
            if not self.state['running'] or self.state['paused']:
                return
            self.accumulator_ms += delta_ms
            interval = REAL_MS_PER_GAME_HOUR / max(1, self.state['speed'])
            advanced = False
            while self.accumulator_ms >= interval:
                advance_game_hour(self.state)
                self.accumulator_ms -= interval
                advanced = True
            if advanced:
                self._persist_locked()
                self.seq += 1
                self._broadcast_locked()


class RoomManager:
    def __init__(self, store=None):
        self.lock = threading.Lock()
        self.rooms = {}
        self.store = store

    def create_room(self, room_id, settings, password=''):
        with self.lock:
            if room_id in self.rooms:
                raise CommandError('That room code is already in use.')
            if self.store and self.store.enabled and self.store.load_room(room_id) is not None:
                raise CommandError('That room code is already in use.')
            room = Room(room_id, settings, password=password, store=self.store)
            if self.store and self.store.enabled:
                self.store.create_room(room_id, room.settings, room.state, password=sanitize_password(password))
            self.rooms[room_id] = room
            return room

    def get(self, room_id):
        with self.lock:
            room = self.rooms.get(room_id)
            if room is not None:
                return room
            if self.store and self.store.enabled:
                room_row = self.store.load_room(room_id)
                if room_row is None:
                    return None
                memberships = self.store.load_memberships(room_id)
                room = Room.from_persisted(room_row, memberships, store=self.store)
                self.rooms[room_id] = room
                return room
            return None

    def _summary_from_persisted_row(self, row):
        settings = row.get('settings') or {}
        state = row.get('state') or {}
        config = state.get('config') or {}
        player_count = len(state.get('players') or []) or int(settings.get('playerCount') or config.get('playerCount') or 0)
        star_count = len(state.get('stars') or []) or int(config.get('starCount') or 0)
        occupied_slots = int(row.get('occupied_slots') or 0)
        return {
            'roomId': row.get('room_id') or '',
            'gameName': settings.get('gameName') or row.get('game_name') or row.get('room_id') or '',
            'description': settings.get('description') or row.get('description') or '',
            'protected': bool(row.get('password_salt') or row.get('password_hash')),
            'playerCount': player_count,
            'starCount': star_count,
            'occupiedSlots': occupied_slots,
            'openSlots': max(0, player_count - occupied_slots),
            'paused': bool(state.get('paused')),
            'running': bool(state.get('running', True)),
            'settings': settings,
            'clockHours': int(state.get('clockHours', 0)),
            'speed': int(state.get('speed', settings.get('startingSpeed', 1) or 1)),
            'started': bool(state.get('started')),
            'seed': state.get('seed'),
            'hostName': row.get('host_name') or '',
            'loaded': False,
            'connectedClients': 0,
            'subscriberCount': 0,
            'createdAt': _serialize_timestamp(row.get('created_at')),
            'updatedAt': _serialize_timestamp(row.get('updated_at')),
        }

    def admin_overview(self):
        with self.lock:
            loaded_rooms = dict(self.rooms)
        persisted_rows = self.store.list_room_summaries() if self.store and self.store.enabled else []
        rooms = {row['room_id']: self._summary_from_persisted_row(row) for row in persisted_rows}
        for room_id, room in loaded_rooms.items():
            summary = room.admin_summary()
            persisted = next((row for row in persisted_rows if row['room_id'] == room_id), None)
            if persisted is not None:
                summary['createdAt'] = _serialize_timestamp(persisted.get('created_at'))
                summary['updatedAt'] = _serialize_timestamp(persisted.get('updated_at'))
            else:
                summary['createdAt'] = None
                summary['updatedAt'] = None
            rooms[room_id] = summary
        room_list = sorted(
            rooms.values(),
            key=lambda item: (
                0 if item.get('loaded') else 1,
                -(item.get('clockHours') or 0),
                item.get('roomId') or '',
            ),
        )
        storage = self.store.describe_storage() if self.store and self.store.enabled else {
            'enabled': False,
            'mode': 'memory',
            'gameCount': len(room_list),
            'userCount': 0,
            'membershipCount': 0,
            'lastRoomUpdate': None,
        }
        storage['loadedRoomCount'] = len(loaded_rooms)
        storage['visibleRoomCount'] = len(room_list)
        storage['lastRoomUpdate'] = _serialize_timestamp(storage.get('lastRoomUpdate'))
        return {
            'rooms': room_list,
            'storage': storage,
        }

    def admin_room_detail(self, room_id):
        room = self.get(room_id)
        if room is None:
            return None
        detail = room.admin_detail()
        room_row = self.store.load_room(room_id) if self.store and self.store.enabled else None
        detail['storage'] = {
            'persisted': room_row is not None,
            'createdAt': _serialize_timestamp((room_row or {}).get('created_at')),
            'updatedAt': _serialize_timestamp((room_row or {}).get('updated_at')),
        }
        return detail

    def admin_delete_room(self, room_id):
        with self.lock:
            room = self.rooms.pop(room_id, None)
        deleted = room is not None
        if self.store and self.store.enabled:
            deleted = self.store.delete_room(room_id) or deleted
        if not deleted:
            raise CommandError('That room does not exist.')
        return {'roomId': room_id, 'deleted': True}

    def admin_toggle_pause(self, room_id):
        room = self.get(room_id)
        if room is None:
            raise CommandError('That room does not exist.')
        return room.admin_toggle_pause()

    def admin_set_speed(self, room_id, speed):
        room = self.get(room_id)
        if room is None:
            raise CommandError('That room does not exist.')
        return room.admin_set_speed(speed)

    def admin_update_settings(self, room_id, changes):
        room = self.get(room_id)
        if room is None:
            raise CommandError('That room does not exist.')
        return room.admin_update_settings(changes)

    def admin_update_password(self, room_id, password):
        room = self.get(room_id)
        if room is None:
            raise CommandError('That room does not exist.')
        return room.admin_update_password(password)

    def admin_save_room_changes(self, room_id, changes=None, password=None, password_supplied=False):
        room = self.get(room_id)
        if room is None:
            raise CommandError('That room does not exist.')
        return room.admin_save_changes(changes=changes, password=password, password_supplied=password_supplied)

    def tick_all(self):
        now = time.monotonic()
        with self.lock:
            rooms = list(self.rooms.values())
        for room in rooms:
            room.tick(now)
