import queue
import threading
import time

from .config import HOST_ONLY_COMMANDS, REAL_MS_PER_GAME_HOUR
from .errors import CommandError
from .game_logic import advance_game_hour, apply_command, create_new_game, set_player_control, update_player_stats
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


class Room:
    def __init__(self, room_id, settings, password=''):
        self.room_id = room_id
        self.lock = threading.Lock()
        self.settings = settings
        self.password = sanitize_password(password)
        self.player_count = self.settings['playerCount']
        self.state = create_new_game(int(time.time() * 1000), player_count=self.player_count, start_paused=True, settings=self.settings)
        update_player_stats(self.state)
        self.participants = {}
        self.subscribers = {}
        self.seq = 0
        self.accumulator_ms = 0.0
        self.last_tick = time.monotonic()

    def _free_player_ids(self):
        taken = {participant['playerId'] for participant in self.participants.values() if participant['playerId'] is not None}
        return [player_id for player_id in range(len(self.state['players'])) if player_id not in taken]

    def _occupied_slots_locked(self):
        return len([participant for participant in self.participants.values() if participant['playerId'] is not None])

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
            'protected': bool(self.password),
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

    def _apply_assignments_locked(self):
        for player in self.state['players']:
            set_player_control(self.state, player['id'], False)
        for participant in self.participants.values():
            if participant['playerId'] is not None:
                set_player_control(self.state, participant['playerId'], True)
                self.state['players'][participant['playerId']]['name'] = participant['name']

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
            if participant is None and self.password and password != self.password:
                raise CommandError('Incorrect room password.')
            if participant is None:
                free_slots = self._free_player_ids()
                if desired_empire is not None and desired_empire in free_slots:
                    player_id = desired_empire
                elif free_slots:
                    player_id = free_slots[0]
                else:
                    raise CommandError('This room is full. Choose a different room code or create a larger room.')
                participant = {
                    'token': token,
                    'name': name,
                    'playerId': player_id,
                    'host': len(self.participants) == 0,
                }
                self.participants[token] = participant
            else:
                participant['name'] = name
            self._apply_assignments_locked()
            self._maybe_auto_start_locked()
            update_player_stats(self.state)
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
        if command in {'set_relation', 'request_alliance', 'send_credits', 'share_tech', 'set_scan_sharing'} and 'targetId' in normalized:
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
                self.seq += 1
                self._broadcast_locked()


class RoomManager:
    def __init__(self):
        self.lock = threading.Lock()
        self.rooms = {}

    def create_room(self, room_id, settings, password=''):
        with self.lock:
            if room_id in self.rooms:
                raise CommandError('That room code is already in use.')
            room = Room(room_id, settings, password=password)
            self.rooms[room_id] = room
            return room

    def get(self, room_id):
        with self.lock:
            return self.rooms.get(room_id)

    def tick_all(self):
        now = time.monotonic()
        with self.lock:
            rooms = list(self.rooms.values())
        for room in rooms:
            room.tick(now)
