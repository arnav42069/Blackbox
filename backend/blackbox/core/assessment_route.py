"""Read the local kernel route for a single explicitly authorized endpoint."""
import ipaddress
import json
import re

from .scope import Scope
from ..tools.web import parse_url


def _result(target, port, status, interface=None, *, vpn_route=False):
    return dict(target=target, port=port, status=status, interface=interface,
                vpn_route=vpn_route, reachability='unverified')


async def assessment_route(url, scope, runner, *, require_vpn):
    target, port = parse_url(url)
    try:
        address = ipaddress.ip_address(target.hostname)
    except ValueError as exc:
        raise ValueError('Route diagnostics require an exact numeric IP in the assessment URL.') from exc
    ip = await Scope(scope).destination(str(address), port)
    if not runner.binaries.get('ip'):
        return _result(ip, port, 'unavailable')
    try:
        route = await runner.run('ip', ['-j', 'route', 'get', ip], timeout=3, cap=8192)
    except OSError:
        return _result(ip, port, 'unavailable')
    if not route.ok:
        status = 'no_route' if 'network is unreachable' in route.stderr.lower() else 'unavailable'
        return _result(ip, port, status)
    try:
        rows = json.loads(route.stdout)
        entry = rows[0] if isinstance(rows, list) and rows else {}
        interface = entry.get('dev')
    except (ValueError, AttributeError):
        return _result(ip, port, 'unavailable')
    if entry.get('type') in {'unreachable', 'blackhole', 'prohibit', 'throw'}:
        return _result(ip, port, 'no_route')
    if not isinstance(interface, str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,32}', interface):
        return _result(ip, port, 'unavailable')
    vpn = not address.is_loopback and interface.startswith(('tun', 'tap', 'wg', 'tailscale', 'ppp'))
    return _result(ip, port, 'vpn_required' if require_vpn and not vpn else 'route_available',
                   interface, vpn_route=vpn)
