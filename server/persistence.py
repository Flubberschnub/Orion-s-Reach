import base64
import hashlib
import json
import os
import secrets
from pathlib import Path

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover - handled at runtime when persistence is enabled
    psycopg = None
    dict_row = None


PASSWORD_ITERATIONS = 120_000


def _hash_password(password, salt_bytes=None):
    if not password:
        return None, None
    salt = salt_bytes or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, PASSWORD_ITERATIONS)
    return base64.b64encode(salt).decode('ascii'), base64.b64encode(digest).decode('ascii')


def _verify_password(password, salt_value, digest_value):
    if not salt_value and not digest_value:
        return not password
    if not password or not salt_value or not digest_value:
        return False
    salt = base64.b64decode(salt_value.encode('ascii'))
    _, computed = _hash_password(password, salt)
    return secrets.compare_digest(computed, digest_value)


def _decode_json_field(value):
    if isinstance(value, str):
        return json.loads(value)
    return value


class PersistenceStore:
    def __init__(self, database_url=''):
        self.database_url = (database_url or '').strip()
        self.enabled = bool(self.database_url)
        if self.enabled and psycopg is None:
            raise RuntimeError('Postgres persistence is configured, but psycopg is not installed. Install requirements.txt first.')

    def connect(self):
        if not self.enabled:
            raise RuntimeError('Persistence store is disabled.')
        return psycopg.connect(self.database_url, autocommit=True, row_factory=dict_row)

    def ensure_schema(self):
        if not self.enabled:
            return
        schema_dir = Path(__file__).resolve().parents[1] / 'docker' / 'postgres' / 'init'
        schema_paths = sorted(schema_dir.glob('*.sql'))
        if not schema_paths:
            return
        with self.connect() as conn, conn.cursor() as cursor:
            for schema_path in schema_paths:
                cursor.execute(schema_path.read_text(encoding='utf-8'))

    def upsert_user(self, client_token, display_name):
        if not self.enabled:
            return None
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                INSERT INTO users (client_token, display_name)
                VALUES (%s, %s)
                ON CONFLICT (client_token)
                DO UPDATE SET
                  display_name = EXCLUDED.display_name,
                  updated_at = NOW(),
                  last_seen_at = NOW()
                RETURNING id, client_token, display_name
                ''',
                (client_token, display_name),
            )
            return cursor.fetchone()

    def create_room(self, room_id, settings, state, password=''):
        if not self.enabled:
            return None
        normalized_password = (password or '').strip()
        salt_value, digest_value = _hash_password(normalized_password)
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                INSERT INTO games (
                  room_id,
                  game_name,
                  description,
                  password_salt,
                  password_hash,
                  admin_password_plaintext,
                  settings,
                  state
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb)
                ''',
                (
                    room_id,
                    settings.get('gameName', ''),
                    settings.get('description', ''),
                    salt_value,
                    digest_value,
                    normalized_password,
                    json.dumps(settings),
                    json.dumps(state),
                ),
            )

    def load_room(self, room_id):
        if not self.enabled:
            return None
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                SELECT
                  room_id,
                  game_name,
                  description,
                  password_salt,
                  password_hash,
                  admin_password_plaintext,
                  settings,
                  state,
                  created_at,
                  updated_at
                FROM games
                WHERE room_id = %s
                ''',
                (room_id,),
            )
            row = cursor.fetchone()
            if not row:
                return None
            row['settings'] = _decode_json_field(row['settings'])
            row['state'] = _decode_json_field(row['state'])
            return row

    def verify_room_password(self, room_row, password):
        return _verify_password(password, room_row.get('password_salt'), room_row.get('password_hash'))

    def save_room(self, room_id, settings, state):
        if not self.enabled:
            return
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                UPDATE games
                SET
                  game_name = %s,
                  description = %s,
                  settings = %s::jsonb,
                  state = %s::jsonb,
                  updated_at = NOW()
                WHERE room_id = %s
                ''',
                (
                    settings.get('gameName', ''),
                    settings.get('description', ''),
                    json.dumps(settings),
                    json.dumps(state),
                    room_id,
                ),
            )

    def set_room_password(self, room_id, password=''):
        if not self.enabled:
            return {
                'admin_password_plaintext': (password or '').strip(),
                'password_salt': None,
                'password_hash': None,
            }
        normalized_password = (password or '').strip()
        salt_value, digest_value = _hash_password(normalized_password)
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                UPDATE games
                SET
                  admin_password_plaintext = %s,
                  password_salt = %s,
                  password_hash = %s,
                  updated_at = NOW()
                WHERE room_id = %s
                RETURNING admin_password_plaintext, password_salt, password_hash
                ''',
                (normalized_password, salt_value, digest_value, room_id),
            )
            row = cursor.fetchone()
            if row is None:
                raise RuntimeError('Cannot update the password for a room that does not exist.')
            return row

    def load_memberships(self, room_id):
        if not self.enabled:
            return []
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                SELECT
                  gm.room_id,
                  gm.user_id,
                  gm.player_id,
                  gm.is_host,
                  u.client_token,
                  u.display_name
                FROM game_memberships gm
                JOIN users u ON u.id = gm.user_id
                WHERE gm.room_id = %s
                ORDER BY gm.player_id ASC
                ''',
                (room_id,),
            )
            return cursor.fetchall()

    def list_room_summaries(self):
        if not self.enabled:
            return []
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                SELECT
                  g.room_id,
                  g.game_name,
                  g.description,
                  g.password_salt,
                  g.password_hash,
                  g.settings,
                  g.state,
                  g.created_at,
                  g.updated_at,
                  COUNT(gm.user_id) AS occupied_slots,
                  COALESCE(MAX(CASE WHEN gm.is_host THEN u.display_name END), '') AS host_name
                FROM games g
                LEFT JOIN game_memberships gm ON gm.room_id = g.room_id
                LEFT JOIN users u ON u.id = gm.user_id
                GROUP BY g.room_id
                ORDER BY g.updated_at DESC, g.room_id ASC
                '''
            )
            rows = cursor.fetchall()
            for row in rows:
                row['settings'] = _decode_json_field(row['settings'])
                row['state'] = _decode_json_field(row['state'])
            return rows

    def describe_storage(self):
        if not self.enabled:
            return {
                'enabled': False,
                'mode': 'memory',
                'gameCount': 0,
                'userCount': 0,
                'membershipCount': 0,
                'lastRoomUpdate': None,
            }
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                SELECT
                  (SELECT COUNT(*) FROM games) AS game_count,
                  (SELECT COUNT(*) FROM users) AS user_count,
                  (SELECT COUNT(*) FROM game_memberships) AS membership_count,
                  (SELECT MAX(updated_at) FROM games) AS last_room_update
                '''
            )
            row = cursor.fetchone() or {}
            return {
                'enabled': True,
                'mode': 'postgres',
                'gameCount': int(row.get('game_count') or 0),
                'userCount': int(row.get('user_count') or 0),
                'membershipCount': int(row.get('membership_count') or 0),
                'lastRoomUpdate': row.get('last_room_update'),
            }

    def delete_room(self, room_id):
        if not self.enabled:
            return False
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                DELETE FROM games
                WHERE room_id = %s
                RETURNING room_id
                ''',
                (room_id,),
            )
            return cursor.fetchone() is not None

    def upsert_membership(self, room_id, client_token, display_name, player_id, is_host):
        if not self.enabled:
            return None
        user = self.upsert_user(client_token, display_name)
        with self.connect() as conn, conn.cursor() as cursor:
            cursor.execute(
                '''
                INSERT INTO game_memberships (room_id, user_id, player_id, is_host)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (room_id, user_id)
                DO UPDATE SET
                  player_id = EXCLUDED.player_id,
                  is_host = EXCLUDED.is_host,
                  updated_at = NOW()
                ''',
                (room_id, user['id'], player_id, bool(is_host)),
            )
        return {
            'roomId': room_id,
            'userId': user['id'],
            'playerId': player_id,
            'host': bool(is_host),
            'token': client_token,
            'name': display_name,
        }


def build_persistence_store_from_env():
    store = PersistenceStore(os.environ.get('ORIONS_REACH_DATABASE_URL', ''))
    store.ensure_schema()
    return store
