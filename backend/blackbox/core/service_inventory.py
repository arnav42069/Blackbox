"""Project verified HTTP observations into a display-only service inventory."""
from __future__ import annotations

import re
from collections.abc import Iterable
from urllib.parse import urlsplit

from .scope import hostname

_DEFAULT_PORTS = {'http': 80, 'https': 443}
_AUTHORITY = re.compile(r'(?:\[[^\[\]@]+\]|[^\[\]:@]+)(?::[0-9]+)?')


def _origin(url: str) -> str | None:
    if '#' in url or any(char.isspace() or not char.isprintable() for char in url):
        return None
    try:
        parsed = urlsplit(url)
        default_port = _DEFAULT_PORTS.get(parsed.scheme)
        if default_port is None or not _AUTHORITY.fullmatch(parsed.netloc) or not parsed.hostname:
            return None
        host = hostname(parsed.hostname)
        port = parsed.port
    except ValueError:
        return None
    if port == 0 or (parsed.netloc.startswith('[') and ':' not in host):
        return None
    authority = f'[{host}]' if ':' in host else host
    if port is not None and port != default_port:
        authority += f':{port}'
    return f'{parsed.scheme}://{authority}'


def observed_services(observations: Iterable[dict]) -> list[dict]:
    """Group supplied receipts by canonical origin, in first-seen order.

    URLs and evidence IDs retain their observed spelling and are deduplicated
    within each origin. Malformed rows are omitted. Receipt verification
    belongs to the caller.
    """
    groups: dict[str, tuple[dict[str, None], dict[str, None]]] = {}
    for observation in observations:
        if not isinstance(observation, dict):
            continue
        url = observation.get('url')
        evidence_id = observation.get('evidence_id')
        status = observation.get('http_status')
        if (not isinstance(url, str) or not isinstance(evidence_id, str) or not evidence_id.strip()
                or type(status) is not int or not 100 <= status <= 599):
            continue
        origin = _origin(url)
        if origin is not None:
            ids, urls = groups.setdefault(origin, ({}, {}))
            ids[evidence_id] = urls[url] = None
    return [{'origin': origin, 'evidence_ids': list(ids), 'urls': list(urls)}
            for origin, (ids, urls) in groups.items()]
