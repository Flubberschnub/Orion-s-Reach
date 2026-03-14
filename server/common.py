import colorsys
import math

from .config import MAX_TICKS_PER_HOUR, MIN_TICKS_PER_HOUR


def clamp(value, minimum, maximum):
    return max(minimum, min(maximum, value))


def sanitize_text(value, maximum_length, default=''):
    value = (value or '').strip()
    return value[:maximum_length] if value else default


def sanitize_choice(value, valid_values, default):
    return value if value in valid_values else default


def sanitize_bool(value, default=False):
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {'1', 'true', 'yes', 'on'}:
            return True
        if normalized in {'0', 'false', 'no', 'off'}:
            return False
    return default


def sanitize_whole_number(value):
    try:
        if value is None or value == '':
            return 0
        parsed = int(math.floor(float(value)))
    except (TypeError, ValueError):
        return 0
    return max(0, parsed)


def sanitize_ticks_per_hour(value, default=1):
    requested = sanitize_whole_number(value) or default
    return int(clamp(requested, MIN_TICKS_PER_HOUR, MAX_TICKS_PER_HOUR))


def sanitize_research_progress(value):
    try:
        parsed = float(value)
        if math.isfinite(parsed):
            return max(0.0, parsed)
    except (TypeError, ValueError):
        pass
    return 0.0


def title_case(text):
    return text[:1].upper() + text[1:] if text else ''


def distance_between_stars(a, b):
    return math.sqrt(
        (a['x'] - b['x']) * (a['x'] - b['x']) +
        (a['y'] - b['y']) * (a['y'] - b['y']) +
        (a['z'] - b['z']) * (a['z'] - b['z'])
    )


def distance_to_point(a, point):
    return math.sqrt(
        (a['x'] - point['x']) * (a['x'] - point['x']) +
        (a['y'] - point['y']) * (a['y'] - point['y']) +
        (a['z'] - point['z']) * (a['z'] - point['z'])
    )


def lerp(a, b, ratio):
    return a + (b - a) * ratio


def seeded_random(seed):
    value = int(seed) % 2147483647
    if value <= 0:
        value += 2147483646

    def rng():
        nonlocal value
        value = value * 16807 % 2147483647
        return (value - 1) / 2147483646

    return rng


def random_from_state(state):
    value = math.sin(state['clockHours'] * 12.9898 + state['seed'] * 0.0001) * 43758.5453
    return value - math.floor(value)


def sanitize_natural_resources(value, seed, star):
    try:
        parsed = float(value)
        if math.isfinite(parsed) and parsed >= 0:
            return int(math.floor(parsed))
    except (TypeError, ValueError):
        pass
    hash_value = abs(math.sin((seed or 1) * 0.001 + star['id'] * 12.9898 + star['x'] * 0.01 + star['z'] * 0.01)) * 43758.5453
    return 5 + int(math.floor((hash_value - math.floor(hash_value)) * 21))


def make_message(hour, text):
    return {'hour': hour, 'text': text}


def push_message(state, text):
    state['messages'].insert(0, make_message(state['clockHours'], text))


def hsl_to_hex(hue, saturation, lightness):
    red, green, blue = colorsys.hls_to_rgb((hue % 360) / 360.0, lightness, saturation)
    return '#%02x%02x%02x' % (int(red * 255), int(green * 255), int(blue * 255))
