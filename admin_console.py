import argparse
import json
import os
import shutil
import sys
import textwrap
import time
from dataclasses import dataclass
from typing import Optional
from urllib import error, parse, request


RESET = '\x1b[0m'
BOLD = '\x1b[1m'
DIM = '\x1b[2m'
CYAN = '\x1b[96m'
GREEN = '\x1b[92m'
YELLOW = '\x1b[93m'
RED = '\x1b[91m'

PAGE_ORDER = ['overview', 'players', 'settings', 'access']
PAGE_LABELS = {
    'overview': 'Overview',
    'players': 'Players',
    'settings': 'Settings',
    'access': 'Access',
}


@dataclass(frozen=True)
class FieldSpec:
    key: str
    label: str
    kind: str
    page: str = 'settings'
    options: tuple[str, ...] = ()
    hint: str = ''
    minimum: Optional[int] = None
    maximum: Optional[int] = None


SETTINGS_FIELDS = [
    FieldSpec('gameName', 'Game Name', 'text', hint='Room title shown in the browser and admin tools.'),
    FieldSpec('description', 'Description', 'text', hint='Single-line room description.'),
    FieldSpec('autoStart', 'Auto Start', 'choice', options=('manual', 'full'), hint='Manual or automatically start when all slots are filled.'),
    FieldSpec('formalAlliances', 'Formal Alliances', 'bool', hint='Whether alliances require explicit acceptance and get alliance rules.'),
    FieldSpec('allianceBreakDelayHours', 'Alliance Break Delay', 'integer', hint='Hours of war notice after breaking an alliance.', minimum=0, maximum=72),
    FieldSpec('tradeScanning', 'Trade Scanning', 'bool', hint='Require stars within scan range before players can trade.'),
    FieldSpec('tradeCost', 'Trade Cost', 'choice', options=('scaled_25',), hint='Tech trade cost model.'),
    FieldSpec('darkGalaxy', 'Dark Galaxy', 'choice', options=('disabled', 'dark_start', 'dark_galaxy'), hint='Galaxy visibility mode.'),
    FieldSpec('galaxyProfile', 'Galaxy Profile', 'choice', options=('custom', 'bright_empire', 'hunters_void', 'iron_corridor', 'shattered_halo'), hint='Named galaxy preset that controls the broad map identity.'),
    FieldSpec('gateBuild', 'Warp Gate Build', 'choice', options=('disabled', 'standard', 'cheap'), hint='Warp gate construction mode.'),
    FieldSpec('carrierCost', 'Carrier Cost', 'integer', hint='Credits required to build a carrier.', minimum=5, maximum=250),
    FieldSpec('experimentationEnabled', 'Experimentation', 'bool', hint='Enable or disable experimentation tech effects.'),
    FieldSpec('terraformingEnabled', 'Terraforming', 'bool', hint='Enable or disable terraforming tech effects.'),
]

ACCESS_FIELDS = [
    FieldSpec('roomPassword', 'Room Password', 'password', page='access', hint='Visible only to admins. Blank removes room protection.'),
]

CHOICE_LABELS = {
    'manual': 'Manual',
    'full': 'Start When Full',
    'disabled': 'Disabled',
    'dark_start': 'Dark Start',
    'dark_galaxy': 'Dark Galaxy',
    'custom': 'Custom',
    'bright_empire': 'Bright Empire',
    'hunters_void': "Hunter's Void",
    'iron_corridor': 'Iron Corridor',
    'shattered_halo': 'Shattered Halo',
    'scaled_25': '25 Credits per Level',
    'standard': 'Standard',
    'cheap': 'Cheap',
}


class ApiError(RuntimeError):
    pass


@dataclass
class FlashMessage:
    text: str = ''
    error: bool = False


class TerminalController:
    def __init__(self):
        self.is_windows = os.name == 'nt'
        self.stdin_fd = None
        self._termios = None
        self._tty = None
        self._old_attrs = None
        self._raw_enabled = False

    def __enter__(self):
        if not sys.stdin.isatty() or not sys.stdout.isatty():
            raise RuntimeError('This admin console needs an interactive terminal.')
        self._enable_ansi()
        if not self.is_windows:
            import termios
            import tty

            self.stdin_fd = sys.stdin.fileno()
            self._termios = termios
            self._tty = tty
            self._old_attrs = termios.tcgetattr(self.stdin_fd)
            tty.setcbreak(self.stdin_fd)
            self._raw_enabled = True
        self.hide_cursor()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.pause_raw()
        self.show_cursor()
        sys.stdout.write(RESET + '\n')
        sys.stdout.flush()

    def _enable_ansi(self):
        if not self.is_windows:
            return
        try:
            import ctypes

            kernel32 = ctypes.windll.kernel32
            handle = kernel32.GetStdHandle(-11)
            mode = ctypes.c_uint()
            if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                kernel32.SetConsoleMode(handle, mode.value | 0x0004)
        except Exception:
            pass

    def hide_cursor(self):
        sys.stdout.write('\x1b[?25l')
        sys.stdout.flush()

    def show_cursor(self):
        sys.stdout.write('\x1b[?25h')
        sys.stdout.flush()

    def pause_raw(self):
        if not self.is_windows and self._raw_enabled and self._old_attrs is not None:
            self._termios.tcsetattr(self.stdin_fd, self._termios.TCSADRAIN, self._old_attrs)
            self._raw_enabled = False
        self.show_cursor()

    def resume_raw(self):
        if not self.is_windows and not self._raw_enabled and self._old_attrs is not None:
            self._tty.setcbreak(self.stdin_fd)
            self._raw_enabled = True
        self.hide_cursor()

    def read_key(self, timeout=0.25):
        if self.is_windows:
            import msvcrt

            deadline = time.time() + timeout
            while time.time() < deadline:
                if msvcrt.kbhit():
                    ch = msvcrt.getwch()
                    if ch in ('\x00', '\xe0'):
                        code = msvcrt.getwch()
                        return {'H': 'UP', 'P': 'DOWN', 'K': 'LEFT', 'M': 'RIGHT', 'S': 'DELETE'}.get(code)
                    if ch == '\r':
                        return 'ENTER'
                    if ch == '\x1b':
                        return 'ESC'
                    if ch == '\t':
                        return 'TAB'
                    if ch == '\x08':
                        return 'BACKSPACE'
                    return ch
                time.sleep(0.01)
            return None

        import select

        ready, _, _ = select.select([sys.stdin], [], [], timeout)
        if not ready:
            return None
        ch = sys.stdin.read(1)
        if ch in ('\r', '\n'):
            return 'ENTER'
        if ch == '\t':
            return 'TAB'
        if ch == '\x7f':
            return 'BACKSPACE'
        if ch == '\x1b':
            ready, _, _ = select.select([sys.stdin], [], [], 0.01)
            if ready:
                second = sys.stdin.read(1)
                if second == '[':
                    ready, _, _ = select.select([sys.stdin], [], [], 0.01)
                    if ready:
                        third = sys.stdin.read(1)
                        if third == '3':
                            ready, _, _ = select.select([sys.stdin], [], [], 0.01)
                            if ready:
                                sys.stdin.read(1)
                            return 'DELETE'
                        return {'A': 'UP', 'B': 'DOWN', 'C': 'RIGHT', 'D': 'LEFT'}.get(third, 'ESC')
            return 'ESC'
        return ch


class AdminClient:
    def __init__(self, base_url, admin_key=''):
        self.base_url = base_url.rstrip('/')
        self.admin_key = admin_key or ''

    def _request(self, method, path, payload=None, query=None):
        url = self.base_url + path
        if query:
            url += '?' + parse.urlencode(query)
        data = None
        headers = {'Accept': 'application/json'}
        if self.admin_key:
            headers['X-Admin-Key'] = self.admin_key
        if payload is not None:
            data = json.dumps(payload).encode('utf-8')
            headers['Content-Type'] = 'application/json; charset=utf-8'
        req = request.Request(url, data=data, headers=headers, method=method)
        try:
            with request.urlopen(req, timeout=10) as response:
                body = response.read().decode('utf-8')
        except error.HTTPError as exc:
            body = exc.read().decode('utf-8', errors='replace')
            try:
                payload = json.loads(body)
                raise ApiError(payload.get('error') or f'HTTP {exc.code}')
            except json.JSONDecodeError:
                raise ApiError(body or f'HTTP {exc.code}')
        except error.URLError as exc:
            raise ApiError(str(exc.reason))
        try:
            payload = json.loads(body or '{}')
        except json.JSONDecodeError as exc:
            raise ApiError(f'Invalid server response: {exc}')
        if not payload.get('ok'):
            raise ApiError(payload.get('error') or 'The server rejected the request.')
        return payload

    def overview(self):
        return self._request('GET', '/api/admin/overview')

    def room_detail(self, room_id):
        return self._request('GET', '/api/admin/room', query={'room': room_id})

    def action(self, room_id, action, **payload):
        body = {'room': room_id, 'action': action}
        body.update(payload)
        return self._request('POST', '/api/admin/action', payload=body)


def style(text, *codes):
    return ''.join(codes) + text + RESET if codes else text


def truncate(text, width):
    text = str(text or '')
    if width <= 0:
        return ''
    if len(text) <= width:
        return text
    if width <= 3:
        return text[:width]
    return text[: width - 3] + '...'


def format_timestamp(value):
    if not value:
        return '-'
    return str(value).replace('T', ' ')[:19]


def bool_label(value):
    return 'Enabled' if bool(value) else 'Disabled'


def choice_label(value):
    return CHOICE_LABELS.get(value, str(value or '-'))


class AdminConsoleApp:
    def __init__(self, client, refresh_interval=5.0):
        self.client = client
        self.refresh_interval = max(1.0, float(refresh_interval))
        self.rooms = []
        self.room_detail = None
        self.selected = 0
        self.room_scroll = 0
        self.page_index = 0
        self.detail_focus = 'rooms'
        self.page_scrolls = {page: 0 for page in PAGE_ORDER}
        self.page_cursors = {'settings': 0, 'access': 0}
        self.draft_changes = {}
        self.password_dirty = False
        self.password_draft = ''
        self.flash = FlashMessage()
        self.admin_auth_mode = 'localhost'
        self.storage = {}
        self.last_refresh = 0.0
        self.term = None

    def current_page(self):
        return PAGE_ORDER[self.page_index]

    def current_room(self):
        if not self.rooms:
            return None
        self.selected = max(0, min(self.selected, len(self.rooms) - 1))
        return self.rooms[self.selected]

    def current_room_id(self):
        room = self.current_room()
        return room.get('roomId') if room else None

    def current_settings(self):
        return (self.room_detail or {}).get('settings') or {}

    def current_access(self):
        return (self.room_detail or {}).get('access') or {}

    def has_drafts(self):
        return bool(self.draft_changes or self.password_dirty)

    def discard_drafts(self, message='Discarded staged changes.'):
        self.draft_changes = {}
        self.password_dirty = False
        self.password_draft = ''
        if message:
            self.set_flash(message)

    def set_flash(self, text, error=False):
        self.flash = FlashMessage(text=text, error=error)

    def sync_selection(self, previous_room_id=None):
        if previous_room_id:
            for index, room in enumerate(self.rooms):
                if room.get('roomId') == previous_room_id:
                    self.selected = index
                    break
            else:
                self.selected = min(self.selected, max(0, len(self.rooms) - 1))
        else:
            self.selected = min(self.selected, max(0, len(self.rooms) - 1))

    def refresh(self, force_detail=False):
        previous_room_id = self.current_room_id() if self.rooms else None
        overview = self.client.overview()
        self.rooms = overview.get('rooms') or []
        self.storage = overview.get('storage') or {}
        self.admin_auth_mode = overview.get('adminAuthMode') or 'localhost'
        self.sync_selection(previous_room_id)
        self.last_refresh = time.time()
        if not self.rooms:
            self.room_detail = None
            if self.has_drafts():
                self.discard_drafts(message='Cleared drafts because the selected room no longer exists.')
            return
        current_id = self.current_room_id()
        detail_room_id = ((self.room_detail or {}).get('summary') or {}).get('roomId')
        should_reload_detail = force_detail or self.room_detail is None or detail_room_id != current_id or not self.has_drafts()
        if should_reload_detail:
            self.load_detail(current_id, clear_drafts=(detail_room_id is not None and detail_room_id != current_id))

    def load_detail(self, room_id=None, clear_drafts=False):
        room_id = room_id or self.current_room_id()
        if not room_id:
            self.room_detail = None
            return
        if clear_drafts and self.has_drafts():
            self.discard_drafts(message='Cleared drafts after switching rooms.')
        self.room_detail = self.client.room_detail(room_id).get('room') or None

    def try_select_room(self, delta):
        if not self.rooms:
            return
        next_index = max(0, min(self.selected + delta, len(self.rooms) - 1))
        if next_index == self.selected:
            return
        if self.has_drafts():
            self.set_flash('Save or cancel your staged changes before switching rooms.', error=True)
            return
        self.selected = next_index
        self.load_detail(clear_drafts=False)

    def switch_page(self, delta=None, absolute=None):
        if absolute is not None:
            self.page_index = max(0, min(absolute, len(PAGE_ORDER) - 1))
            return
        if delta is None:
            return
        self.page_index = (self.page_index + delta) % len(PAGE_ORDER)

    def current_fields(self):
        page = self.current_page()
        if page == 'settings':
            return SETTINGS_FIELDS
        if page == 'access':
            return ACCESS_FIELDS
        return []

    def selected_field_index(self):
        page = self.current_page()
        fields = self.current_fields()
        if not fields:
            return 0
        index = self.page_cursors.get(page, 0)
        index = max(0, min(index, len(fields) - 1))
        self.page_cursors[page] = index
        return index

    def selected_field(self):
        fields = self.current_fields()
        if not fields:
            return None
        return fields[self.selected_field_index()]

    def field_has_draft(self, field):
        if field.page == 'access':
            return self.password_dirty
        return field.key in self.draft_changes

    def field_current_value(self, field):
        if field.page == 'access':
            if self.password_dirty:
                return self.password_draft
            access = self.current_access()
            return access.get('passwordValue', '') if access.get('passwordVisible') else ''
        if field.key in self.draft_changes:
            return self.draft_changes[field.key]
        return self.current_settings().get(field.key)

    def field_saved_value(self, field):
        if field.page == 'access':
            access = self.current_access()
            if access.get('passwordVisible'):
                return access.get('passwordValue', '')
            return None
        return self.current_settings().get(field.key)

    def format_field_value(self, field, value):
        if field.page == 'access':
            access = self.current_access()
            if not access.get('passwordVisible') and not self.password_dirty:
                return '<legacy hashed-only>'
            return value or '<no password>'
        if field.kind == 'bool':
            return bool_label(value)
        if field.kind == 'choice':
            return choice_label(value)
        return str(value if value not in (None, '') else '-')

    def stage_field_value(self, field, value):
        if field.page == 'access':
            saved = self.field_saved_value(field)
            if saved is not None and value == saved:
                self.password_dirty = False
                self.password_draft = ''
            else:
                self.password_dirty = True
                self.password_draft = value
            return
        saved = self.field_saved_value(field)
        if value == saved:
            self.draft_changes.pop(field.key, None)
        else:
            self.draft_changes[field.key] = value

    def coerce_input_value(self, field, raw_value):
        text = str(raw_value or '')
        if field.kind in {'text', 'password'}:
            return text
        if field.kind == 'integer':
            try:
                parsed = int(text.strip())
            except ValueError:
                raise ApiError(f'{field.label} expects a whole number.')
            if field.minimum is not None:
                parsed = max(field.minimum, parsed)
            if field.maximum is not None:
                parsed = min(field.maximum, parsed)
            return parsed
        if field.kind == 'bool':
            lowered = text.strip().lower()
            if lowered in {'1', 'true', 'yes', 'on', 'enabled'}:
                return True
            if lowered in {'0', 'false', 'no', 'off', 'disabled'}:
                return False
            raise ApiError(f'{field.label} expects true/false.')
        if field.kind == 'choice':
            lowered = text.strip()
            if lowered not in field.options:
                raise ApiError(f'{field.label} must be one of: ' + ', '.join(field.options))
            return lowered
        return text

    def cycle_field(self, field, direction):
        current = self.field_current_value(field)
        if field.kind == 'bool':
            self.stage_field_value(field, not bool(current))
            return True
        if field.kind == 'choice':
            options = list(field.options)
            if not options:
                return False
            current_key = current if current in options else options[0]
            next_index = (options.index(current_key) + direction) % len(options)
            self.stage_field_value(field, options[next_index])
            return True
        if field.kind == 'integer':
            base = current if isinstance(current, int) else self.field_saved_value(field) or 0
            next_value = int(base) + direction
            if field.minimum is not None:
                next_value = max(field.minimum, next_value)
            if field.maximum is not None:
                next_value = min(field.maximum, next_value)
            self.stage_field_value(field, next_value)
            return True
        return False

    def save_drafts(self):
        room = self.current_room()
        if not room:
            raise ApiError('No room is selected.')
        if not self.has_drafts():
            self.set_flash('There are no staged changes to save.')
            return
        payload = {}
        if self.draft_changes:
            payload['changes'] = dict(self.draft_changes)
        if self.password_dirty:
            payload['password'] = self.password_draft
        self.client.action(room.get('roomId'), 'save_room_changes', **payload)
        self.refresh(force_detail=True)
        self.discard_drafts(message='Saved staged changes.')

    def edit_text_value(self, title, initial='', note=''):
        buffer = list(str(initial or ''))
        cursor = len(buffer)
        while True:
            self.render_editor(title, ''.join(buffer), cursor, note)
            key = self.term.read_key(timeout=0.25)
            if key is None:
                continue
            if key == 'ENTER':
                return ''.join(buffer)
            if key == 'ESC':
                return None
            if key == 'LEFT':
                cursor = max(0, cursor - 1)
                continue
            if key == 'RIGHT':
                cursor = min(len(buffer), cursor + 1)
                continue
            if key == 'BACKSPACE':
                if cursor > 0:
                    del buffer[cursor - 1]
                    cursor -= 1
                continue
            if key == 'DELETE':
                if cursor < len(buffer):
                    del buffer[cursor]
                continue
            if isinstance(key, str) and len(key) == 1 and 32 <= ord(key) <= 126:
                buffer.insert(cursor, key)
                cursor += 1

    def confirm(self, title):
        response = self.edit_text_value(title + ' Type YES to confirm.', '', 'Press Enter to confirm or Esc to cancel.')
        return (response or '').strip().upper() == 'YES'

    def edit_selected_field(self):
        field = self.selected_field()
        if field is None:
            self.set_flash('This page has no editable field selected.', error=True)
            return
        if field.kind in {'bool', 'choice'}:
            self.cycle_field(field, 1)
            self.set_flash(f'Staged change for {field.label}.')
            return
        initial = self.field_current_value(field)
        note = field.hint
        if field.kind == 'integer':
            note = (note + ' Use digits only.').strip()
        result = self.edit_text_value(field.label, initial=initial, note=note)
        if result is None:
            self.set_flash(f'Cancelled editing {field.label}.')
            return
        value = self.coerce_input_value(field, result)
        self.stage_field_value(field, value)
        self.set_flash(f'Staged change for {field.label}.')

    def prompt_speed(self):
        room = self.current_room()
        if not room:
            raise ApiError('No room is selected.')
        result = self.edit_text_value('Ticks Per Hour', initial=str(room.get('speed', 1)), note='Change live room speed. Press Esc to cancel.')
        if result is None:
            self.set_flash('Cancelled speed change.')
            return
        try:
            speed = int(result.strip())
        except ValueError:
            raise ApiError('Ticks per hour must be a whole number.')
        self.client.action(room.get('roomId'), 'set_speed', speed=speed)
        self.refresh(force_detail=True)
        self.set_flash('Updated room speed.')

    def render_editor(self, title, value, cursor, note=''):
        size = shutil.get_terminal_size((100, 24))
        width = max(72, min(size.columns - 4, 120))
        visible_width = max(16, width - 10)
        left = max(0, cursor - visible_width + 1)
        right = left + visible_width
        visible = value[left:right]
        cursor_in_window = cursor - left
        visible_with_cursor = visible[:cursor_in_window] + '|' + visible[cursor_in_window:]
        lines = [
            style('ORION\'S REACH ADMIN EDITOR', BOLD, CYAN),
            '',
            title,
            note or 'Enter saves. Esc cancels.',
            '',
            '[' + truncate(visible_with_cursor, width - 2) + ']',
            '',
            'Enter save   Esc cancel   Left/Right move cursor   Backspace/Delete edit text',
        ]
        sys.stdout.write('\x1b[2J\x1b[H')
        for line in lines:
            sys.stdout.write(truncate(line, width) + '\n')
        sys.stdout.flush()

    def room_lines(self, width):
        if not self.rooms:
            return ['No rooms found.']
        lines = []
        for index, room in enumerate(self.rooms):
            selected = index == self.selected
            focus_marker = '>' if selected else ' '
            active_marker = '*' if selected and self.detail_focus == 'rooms' else ' '
            live_tag = 'LIVE' if room.get('loaded') else 'DB  '
            state_tag = 'PAUSE' if room.get('paused') else 'RUN  '
            line = (
                f"{focus_marker}{active_marker} {truncate(room.get('roomId', '-'), 12):<12} {live_tag:<4} {state_tag:<5} "
                f"cy {int(room.get('clockHours', 0)):<5} {room.get('occupiedSlots', 0)}/{room.get('playerCount', 0)} @ {room.get('speed', 1)}/h"
            )
            lines.append(truncate(line, width))
        return lines

    def field_line(self, field, width, selected):
        value = self.format_field_value(field, self.field_current_value(field))
        draft_marker = '*' if self.field_has_draft(field) else ' '
        cursor_marker = '>' if selected and self.detail_focus == 'detail' else ' '
        label = truncate(field.label, 22).ljust(22)
        return truncate(f"{cursor_marker}{draft_marker} {label} {value}", width)

    def overview_lines(self, width):
        summary = (self.room_detail or {}).get('summary') or {}
        settings = self.current_settings()
        access = self.current_access()
        lines = [
            summary.get('gameName') or summary.get('roomId') or 'Unnamed room',
            f"Room ID: {summary.get('roomId', '-')}",
            f"Host: {summary.get('hostName') or '-'}",
            f"State: {'paused' if summary.get('paused') else 'running'}   Started: {summary.get('started')}   Speed: {summary.get('speed', 1)} tick/h",
            f"Cycle: {summary.get('clockHours', 0)}   Slots: {summary.get('occupiedSlots', 0)}/{summary.get('playerCount', 0)}   Stars: {summary.get('starCount', 0)}",
            f"Connected clients: {summary.get('connectedClients', 0)}   Subscribers: {summary.get('subscriberCount', 0)}",
            f"Created: {format_timestamp(((self.room_detail or {}).get('storage') or {}).get('createdAt'))}",
            f"Updated: {format_timestamp(((self.room_detail or {}).get('storage') or {}).get('updatedAt'))}",
            '',
            'Description',
        ]
        description = settings.get('description') or summary.get('description') or '-'
        lines.extend(textwrap.wrap(description, width=max(12, width)) or ['-'])
        lines.extend([
            '',
            'Access',
            f"Protected: {access.get('protected')}   Password state: {access.get('passwordState', '-')}",
        ])
        lines.extend(textwrap.wrap(access.get('passwordNote') or '-', width=max(12, width)) or ['-'])
        lines.extend([
            '',
            'Tips',
            'Tab switches focus between the room list and the detail pane.',
            '[ and ] switch pages. Use 1-4 to jump directly to a page.',
            'On settings/access pages, stage edits locally, then press S to save or C to cancel.',
        ])
        return [truncate(line, width) for line in lines]

    def players_lines(self, width):
        lines = ['Players']
        for player in (self.room_detail or {}).get('players') or []:
            line = (
                f"[{player.get('id')}] {truncate(player.get('name') or '-', 14):<14} "
                f"stars {player.get('stars', 0):<3} carriers {player.get('carriers', 0):<3} "
                f"credits {player.get('credits', 0):<6} focus {truncate(player.get('researchFocus') or '-', 14)}"
            )
            if player.get('controlled'):
                line += ' human'
            if player.get('defeated'):
                line += ' defeated'
            lines.append(truncate(line, width))
        lines.extend(['', 'Memberships'])
        for membership in (self.room_detail or {}).get('memberships') or []:
            status = 'host' if membership.get('host') else 'slot'
            connected = 'connected' if membership.get('connected') else 'offline'
            line = f"{truncate(membership.get('name') or '-', 16):<16} -> empire {membership.get('playerId')}  {status:<4}  {connected}"
            lines.append(truncate(line, width))
        return lines

    def settings_lines(self, width):
        lines = []
        for index, field in enumerate(SETTINGS_FIELDS):
            selected = index == self.selected_field_index()
            lines.append(self.field_line(field, width, selected))
            if selected:
                lines.append(truncate('    ' + (field.hint or ''), width))
        if not lines:
            lines.append('No editable settings.')
        return lines

    def access_lines(self, width):
        access = self.current_access()
        lines = [
            truncate(f"Protected: {access.get('protected')}   Password state: {access.get('passwordState', '-')}", width),
            truncate(access.get('passwordNote') or '-', width),
            '',
        ]
        for index, field in enumerate(ACCESS_FIELDS):
            selected = index == self.selected_field_index()
            lines.append(self.field_line(field, width, selected))
            if selected:
                lines.append(truncate('    ' + (field.hint or ''), width))
        lines.extend([
            '',
            truncate('Blank password removes protection. Legacy hashed-only rooms can be reset here.', width),
        ])
        return lines

    def detail_content_lines(self, width):
        page = self.current_page()
        if not self.room_detail:
            return ['Select a room to inspect it.']
        if page == 'overview':
            return self.overview_lines(width)
        if page == 'players':
            return self.players_lines(width)
        if page == 'settings':
            return self.settings_lines(width)
        if page == 'access':
            return self.access_lines(width)
        return ['Unknown page.']

    def paged_view(self, lines, width, height, page):
        viewport = max(1, height)
        if page in {'settings', 'access'}:
            cursor = self.selected_field_index()
            line_target = cursor * 2
            scroll = self.page_scrolls.get(page, 0)
            if line_target < scroll:
                scroll = line_target
            if line_target >= scroll + viewport:
                scroll = line_target - viewport + 1
            self.page_scrolls[page] = max(0, scroll)
        else:
            scroll = max(0, self.page_scrolls.get(page, 0))
        visible = lines[scroll: scroll + viewport]
        if len(visible) < viewport:
            visible.extend([''] * (viewport - len(visible)))
        return [truncate(line, width) for line in visible]

    def draw_box(self, title, body_lines, width, height):
        width = max(24, width)
        height = max(6, height)
        inner = width - 4
        body_height = height - 4
        clipped = [truncate(line, inner) for line in body_lines[:body_height]]
        while len(clipped) < body_height:
            clipped.append('')
        lines = ['+' + '-' * (width - 2) + '+']
        lines.append('| ' + truncate(title, inner).ljust(inner) + ' |')
        lines.append('+' + '-' * (width - 2) + '+')
        lines.extend('| ' + line.ljust(inner) + ' |' for line in clipped)
        lines.append('+' + '-' * (width - 2) + '+')
        return lines[:height]

    def build_rooms_panel(self, width, height):
        body_height = max(1, height - 4)
        lines = self.room_lines(width - 4)
        if self.selected < self.room_scroll:
            self.room_scroll = self.selected
        if self.selected >= self.room_scroll + body_height:
            self.room_scroll = self.selected - body_height + 1
        visible = lines[self.room_scroll: self.room_scroll + body_height]
        if len(visible) < body_height:
            visible.extend([''] * (body_height - len(visible)))
        return self.draw_box('Rooms', visible, width, height)

    def build_detail_panel(self, width, height):
        body_height = max(1, height - 4)
        inner_width = width - 4
        tabs = []
        for index, page in enumerate(PAGE_ORDER, start=1):
            label = PAGE_LABELS[page]
            active = page == self.current_page()
            tabs.append(f"[{index}:{label}]" if active else f" {index}:{label} ")
        header_lines = [
            truncate(' '.join(tabs), inner_width),
            truncate(
                f"Focus: {'ROOM LIST' if self.detail_focus == 'rooms' else 'DETAIL PANE'}   "
                f"Drafts: {'yes' if self.has_drafts() else 'no'}",
                inner_width,
            ),
            '',
        ]
        content_height = max(1, body_height - len(header_lines))
        content = self.detail_content_lines(inner_width)
        visible_content = self.paged_view(content, inner_width, content_height, self.current_page())
        body_lines = header_lines + visible_content
        return self.draw_box('Room Detail', body_lines, width, height)

    def render(self):
        size = shutil.get_terminal_size((140, 42))
        width = max(108, size.columns)
        height = max(30, size.lines)
        left_width = min(44, max(34, width // 3))
        right_width = max(56, width - left_width - 3)
        body_height = max(16, height - 8)
        rooms_panel = self.build_rooms_panel(left_width, body_height)
        detail_panel = self.build_detail_panel(right_width, body_height)

        header1 = style('ORION\'S REACH ADMIN CONSOLE', BOLD, CYAN)
        header2 = (
            f"Server: {self.client.base_url}   Auth: {self.admin_auth_mode}   Mode: {self.storage.get('mode', 'memory')}   "
            f"Rooms: {self.storage.get('visibleRoomCount', len(self.rooms))}   Loaded: {self.storage.get('loadedRoomCount', 0)}   "
            f"Users: {self.storage.get('userCount', 0)}   Memberships: {self.storage.get('membershipCount', 0)}"
        )
        header3 = f"Last DB update: {format_timestamp(self.storage.get('lastRoomUpdate'))}   Auto refresh: {int(self.refresh_interval)}s"
        footer1 = 'Tab focus  J/K or arrows move  [ ] or 1-4 pages  Enter/E edit or cycle  G speed  P pause  X delete  R refresh  Q quit'
        footer2 = 'On Settings/Access: S save drafts, C cancel drafts. Esc cancels the live editor without applying changes.'
        flash_style = RED if self.flash.error else (YELLOW if self.has_drafts() else GREEN)
        flash_text = self.flash.text or ('Staged changes are pending save.' if self.has_drafts() else 'Ready.')
        footer3 = style(flash_text, flash_style, BOLD if self.flash.text or self.has_drafts() else DIM)

        sys.stdout.write('\x1b[2J\x1b[H')
        sys.stdout.write(truncate(header1, width) + '\n')
        sys.stdout.write(truncate(header2, width) + '\n')
        sys.stdout.write(truncate(header3, width) + '\n')
        sys.stdout.write('\n')
        for left, right in zip(rooms_panel, detail_panel):
            sys.stdout.write(left.ljust(left_width) + '   ' + right + '\n')
        sys.stdout.write('\n')
        sys.stdout.write(truncate(style(footer1, DIM), width) + '\n')
        sys.stdout.write(truncate(style(footer2, DIM), width) + '\n')
        sys.stdout.write(truncate(footer3, width) + '\n')
        sys.stdout.flush()

    def handle_page_navigation(self, key):
        if key == '[':
            self.switch_page(delta=-1)
            return True
        if key == ']':
            self.switch_page(delta=1)
            return True
        if key in {'1', '2', '3', '4'}:
            self.switch_page(absolute=int(key) - 1)
            return True
        return False

    def handle_key(self, key):
        if key is None:
            return True
        if self.handle_page_navigation(key):
            return True
        lowered = key.lower() if isinstance(key, str) and len(key) == 1 else key
        if lowered in {'q'}:
            return False
        if lowered == 'TAB':
            self.detail_focus = 'detail' if self.detail_focus == 'rooms' else 'rooms'
            return True
        if lowered in {'r', 'ENTER'} and self.detail_focus == 'rooms':
            self.refresh(force_detail=True)
            self.set_flash('Refreshed admin data.')
            return True
        if lowered in {'j', 'DOWN'}:
            if self.detail_focus == 'rooms':
                self.try_select_room(1)
            else:
                page = self.current_page()
                if page in {'settings', 'access'}:
                    fields = self.current_fields()
                    if fields:
                        self.page_cursors[page] = min(self.selected_field_index() + 1, len(fields) - 1)
                else:
                    self.page_scrolls[page] = self.page_scrolls.get(page, 0) + 1
            return True
        if lowered in {'k', 'UP'}:
            if self.detail_focus == 'rooms':
                self.try_select_room(-1)
            else:
                page = self.current_page()
                if page in {'settings', 'access'}:
                    self.page_cursors[page] = max(self.selected_field_index() - 1, 0)
                else:
                    self.page_scrolls[page] = max(0, self.page_scrolls.get(page, 0) - 1)
            return True
        if lowered == 'p':
            room = self.current_room()
            if not room:
                self.set_flash('No room is selected.', error=True)
                return True
            self.client.action(room.get('roomId'), 'toggle_pause')
            self.refresh(force_detail=True)
            self.set_flash('Toggled pause state.')
            return True
        if lowered == 'g':
            self.prompt_speed()
            return True
        if lowered == 'x':
            room = self.current_room()
            if not room:
                self.set_flash('No room is selected.', error=True)
                return True
            room_id = room.get('roomId') or ''
            if not self.confirm(f'Delete room {room_id}?'):
                self.set_flash('Deletion cancelled.')
                return True
            self.client.action(room_id, 'delete_room')
            self.refresh(force_detail=True)
            self.set_flash(f'Deleted room {room_id}.')
            return True
        if self.detail_focus == 'detail' and self.current_page() in {'settings', 'access'}:
            field = self.selected_field()
            if lowered == 'LEFT' and field is not None:
                if self.cycle_field(field, -1):
                    self.set_flash(f'Staged change for {field.label}.')
                return True
            if lowered == 'RIGHT' and field is not None:
                if self.cycle_field(field, 1):
                    self.set_flash(f'Staged change for {field.label}.')
                return True
            if lowered in {'e', 'ENTER'}:
                self.edit_selected_field()
                return True
            if lowered == 's':
                self.save_drafts()
                return True
            if lowered == 'c':
                if self.has_drafts():
                    self.discard_drafts()
                else:
                    self.set_flash('There are no staged changes to cancel.')
                return True
        if lowered == 'r':
            self.refresh(force_detail=True)
            self.set_flash('Refreshed admin data.')
            return True
        return True

    def run(self):
        with TerminalController() as term:
            self.term = term
            try:
                self.refresh(force_detail=True)
                self.set_flash('Connected to admin API.')
            except ApiError as exc:
                self.last_refresh = time.time()
                self.set_flash(str(exc), error=True)
            while True:
                if not self.has_drafts() and time.time() - self.last_refresh >= self.refresh_interval:
                    try:
                        self.refresh(force_detail=False)
                    except ApiError as exc:
                        self.last_refresh = time.time()
                        self.set_flash(str(exc), error=True)
                self.render()
                key = self.term.read_key(timeout=0.25)
                try:
                    if not self.handle_key(key):
                        return 0
                except ApiError as exc:
                    self.last_refresh = time.time()
                    self.set_flash(str(exc), error=True)
                except KeyboardInterrupt:
                    return 0
        return 0


def main():
    parser = argparse.ArgumentParser(description='Terminal admin console for Orion\'s Reach multiplayer rooms.')
    parser.add_argument('--server', default=os.environ.get('ORIONS_REACH_ADMIN_URL', 'http://127.0.0.1:8765'), help='Base multiplayer server URL.')
    parser.add_argument('--admin-key', default=os.environ.get('ORIONS_REACH_ADMIN_KEY', ''), help='Admin API key, if the server requires one.')
    parser.add_argument('--refresh', type=float, default=5.0, help='Auto-refresh interval in seconds.')
    args = parser.parse_args()
    app = AdminConsoleApp(AdminClient(args.server, args.admin_key), refresh_interval=args.refresh)
    try:
        return app.run()
    except ApiError as exc:
        print(f'Admin console error: {exc}', file=sys.stderr)
        return 1
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 0


if __name__ == '__main__':
    raise SystemExit(main())
