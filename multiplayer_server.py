import json
import os
import queue
import threading
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from server.config import MAX_PLAYER_COUNT, MIN_PLAYER_COUNT
from server.errors import CommandError
from server.persistence import build_persistence_store_from_env
from server.rooms import (
    RoomManager,
    sanitize_empire_choice,
    sanitize_name,
    sanitize_password,
    sanitize_room_id,
)
from server.settings import sanitize_game_settings

ROOT = Path(__file__).resolve().parent
HOST = os.environ.get('ORIONS_REACH_HOST', '0.0.0.0')
PORT = int(os.environ.get('ORIONS_REACH_PORT', '8765'))
PERSISTENCE = build_persistence_store_from_env()
MANAGER = RoomManager(store=PERSISTENCE)


class OrionRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == '/api/status':
            self.send_json({
                'ok': True,
                'multiplayer': True,
                'minPlayers': MIN_PLAYER_COUNT,
                'maxPlayers': MAX_PLAYER_COUNT,
                'persistence': 'postgres' if PERSISTENCE.enabled else 'memory',
            })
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
    mode = 'Postgres persistence' if PERSISTENCE.enabled else 'in-memory mode'
    print(f"Multiplayer server running at http://{HOST}:{PORT} ({mode}; use this machine's LAN IP for other devices)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
