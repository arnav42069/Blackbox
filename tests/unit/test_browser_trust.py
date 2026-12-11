import time
from concurrent.futures import ThreadPoolExecutor

from blackbox.api.auth import Auth


def test_ticket_is_single_use_and_trust_survives_restart(tmp_path):
    first = Auth(tmp_path)
    with ThreadPoolExecutor(2) as pool:
        outcomes = list(pool.map(first.exchange, [first.pairing]*2))
    token, = [value for value in outcomes if value]
    second = Auth(tmp_path)
    assert second.accepts('Bearer '+token)
    second.revoke_all()
    assert not first.accepts('Bearer '+token)
    assert second.exchange(second.pairing) is None


def test_expired_ticket_and_other_installation_are_rejected(tmp_path, monkeypatch):
    auth = Auth(tmp_path)
    ticket = auth.pairing
    token = auth.exchange(auth.ticket())
    other = tmp_path/'other'
    other.mkdir()
    assert not Auth(other).accepts('Bearer '+token)
    now = time.time()
    monkeypatch.setattr(time,'time',lambda: now+121)
    assert auth.exchange(ticket) is None
