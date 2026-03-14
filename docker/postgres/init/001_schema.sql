CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  client_token TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS games (
  room_id TEXT PRIMARY KEY,
  game_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  password_salt TEXT,
  password_hash TEXT,
  settings JSONB NOT NULL,
  state JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS game_memberships (
  room_id TEXT NOT NULL REFERENCES games(room_id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL,
  is_host BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, user_id),
  UNIQUE (room_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_game_memberships_user_id
  ON game_memberships (user_id);
