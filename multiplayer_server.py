import json
import os
import queue
import threading
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from server.game_logic import (
    CommandError,
    MAX_PLAYER_COUNT,
    MIN_PLAYER_COUNT,
    REAL_MS_PER_GAME_HOUR,
    advance_game_hour,
    apply_command,
    create_new_game,
    create_perspective_mapping,
    push_message,
    sanitize_game_settings,
    sanitize_player_count,
    serialize_state_for_player,
    set_player_control,
    update_player_stats,
)

ROOT = Path(__file__).resolve().parent
HOST = os.environ.get('ORIONS_REACH_HOST', '0.0.0.0')
PORT = int(os.environ.get('ORIONS_REACH_PORT', '8765'))
HOST_ONLY_COMMANDS = {'toggle_pause', 'set_speed', 'advance_24', 'new_game'}


class Room:
    def __init__(self, room_id, settings, password=''):
        self.room_id = room_id
        self.lock = threading.Lock()
        self.settings = sanitize_game_settings(settings)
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
        push_message(self.state, 'All command slots are filled. Auto-start engaged.')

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


MANAGER = RoomManager()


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


class OrionRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == '/api/status':
            self.send_json({'ok': True, 'multiplayer': True, 'minPlayers': MIN_PLAYER_COUNT, 'maxPlayers': MAX_PLAYER_COUNT})
            return
        if parsed.path == '/api/room-info':
            self.handle_room_info(parsed)
            return
        if parsed.path == '/api/stream':
            self.handle_stream(parsed)
            return
        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == '/api/create-room':
            self.handle_create_room()
            return
        if parsed.path == '/api/join':
            self.handle_join()
            return
        if parsed.path == '/api/command':
            self.handle_command()
            return
        self.send_error(HTTPStatus.NOT_FOUND, 'Unknown API route')

    def read_json(self):
        length = int(self.headers.get('Content-Length', '0') or '0')
        raw = self.rfile.read(length) if length > 0 else b'{}'
        if not raw:
            return {}
        return json.loads(raw.decode('utf-8'))

    def send_json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def handle_create_room(self):
        try:
            payload = self.read_json()
            room_id = sanitize_room_id(payload.get('room'))
            settings = sanitize_game_settings(payload.get('settings'), payload.get('playerCount'))
            room = MANAGER.create_room(room_id, settings, password=sanitize_password(payload.get('password')))
            self.send_json({'ok': True, 'room': room.describe()})
        except CommandError as error:
            self.send_json({'ok': False, 'error': str(error)}, status=HTTPStatus.BAD_REQUEST)

    def handle_room_info(self, parsed):
        room_id = sanitize_room_id(parse_qs(parsed.query).get('room', ['default'])[0])
        room = MANAGER.get(room_id)
        if room is None:
            self.send_json({'ok': False, 'error': 'That room does not exist.'}, status=HTTPStatus.NOT_FOUND)
            return
        self.send_json({'ok': True, 'room': room.describe()})

    def handle_join(self):
        try:
            payload = self.read_json()
            room_id = sanitize_room_id(payload.get('room'))
            token = payload.get('token') or ''
            if not token:
                raise CommandError('A client token is required.')
            room = MANAGER.get(room_id)
            if room is None:
                raise CommandError('That room does not exist. Ask the host to create it first.')
            name = sanitize_name(payload.get('name'))
            desired_empire = sanitize_empire_choice(payload.get('empire'))
            snapshot = room.join(token, name, desired_empire, sanitize_password(payload.get('password')))
            self.send_json({'ok': True, 'snapshot': snapshot})
        except CommandError as error:
            self.send_json({'ok': False, 'error': str(error)}, status=HTTPStatus.BAD_REQUEST)

    def handle_command(self):
        try:
            payload = self.read_json()
            room_id = sanitize_room_id(payload.get('room'))
            token = payload.get('token') or ''
            room = MANAGER.get(room_id)
            if room is None:
                raise CommandError('That room does not exist.')
            command = payload.get('command') or ''
            result = room.handle_command(token, command, payload.get('payload'))
            self.send_json(result)
        except CommandError as error:
            self.send_json({'ok': False, 'error': str(error)}, status=HTTPStatus.BAD_REQUEST)

    def handle_stream(self, parsed):
        params = parse_qs(parsed.query)
        room_id = sanitize_room_id(params.get('room', ['default'])[0])
        token = params.get('token', [''])[0]
        room = MANAGER.get(room_id)
        if room is None:
            self.send_error(HTTPStatus.NOT_FOUND, 'Room not found')
            return
        try:
            subscriber = room.add_subscriber(token)
        except CommandError as error:
            self.send_error(HTTPStatus.BAD_REQUEST, str(error))
            return
        self.send_response(HTTPStatus.OK)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Connection', 'keep-alive')
        self.end_headers()
        try:
            while True:
                try:
                    event = subscriber['queue'].get(timeout=15)
                    payload = json.dumps(event).encode('utf-8')
                    self.wfile.write(b'data: ' + payload + b'\n\n')
                except queue.Empty:
                    self.wfile.write(b': heartbeat\n\n')
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            room.remove_subscriber(subscriber)


def tick_forever():
    while True:
        MANAGER.tick_all()
        time.sleep(0.05)


def main():
    ticker = threading.Thread(target=tick_forever, daemon=True)
    ticker.start()
    server = ThreadingHTTPServer((HOST, PORT), OrionRequestHandler)
    print(f"Multiplayer server running at http://{HOST}:{PORT} (use this machine's LAN IP for other devices)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
