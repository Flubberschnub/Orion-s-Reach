import json
import re
from pathlib import Path

INITIAL_COMMAND_MESSAGE = 'Command uplink active. Expand quickly, upgrade with intent, and keep your carriers moving.'


def load_bulletin_text():
    shared_path = Path(__file__).resolve().parents[1] / 'shared' / 'bulletin-content.js'
    source = shared_path.read_text(encoding='utf-8')
    match = re.search(r'String\.raw`(.*?)`', source, re.S)
    if not match:
        raise RuntimeError('Unable to load bulletin content from shared/bulletin-content.js')
    return json.loads(match.group(1))


BULLETIN_TEXT = load_bulletin_text()


def format_bulletin_template(template_key, **values):
    template = BULLETIN_TEXT.get('templates', {}).get(template_key, '')
    for key, value in values.items():
        template = template.replace('{' + key + '}', str(value))
    return template


def get_cycle_bulletin_line(clock_hours, production_cycle_hours, seed=0):
    lines = BULLETIN_TEXT.get('cycleLines', [])
    if not lines:
        return ''
    cycle_index = max(0, clock_hours // production_cycle_hours)
    return lines[(cycle_index + abs(int(seed or 0))) % len(lines)]
