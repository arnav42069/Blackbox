from copy import deepcopy

import pytest

from blackbox.core.service_inventory import observed_services


def receipt(url, evidence_id, status=200, **fields):
    return {'url': url, 'http_status': status, 'evidence_id': evidence_id, **fields}


def test_groups_exact_origins_and_keeps_first_seen_receipts_and_urls():
    first = 'HTTP://Example.test:80/status'
    second = 'http://example.test/reference'
    observations = [
        receipt(first, 'receipt-3'),
        receipt('https://example.test:443/status', 'receipt-4'),
        receipt(first, 'receipt-3'),
        receipt(second, 'receipt-1'),
        receipt('http://example.test:8080/status', 'receipt-5'),
        receipt(first, 'receipt-2'),
        receipt('http://other.test/status', 'receipt-6'),
    ]
    before = deepcopy(observations)
    assert observed_services(iter(observations)) == [
        {'origin': 'http://example.test', 'evidence_ids': ['receipt-3', 'receipt-1', 'receipt-2'],
         'urls': [first, second]},
        {'origin': 'https://example.test', 'evidence_ids': ['receipt-4'],
         'urls': ['https://example.test:443/status']},
        {'origin': 'http://example.test:8080', 'evidence_ids': ['receipt-5'],
         'urls': ['http://example.test:8080/status']},
        {'origin': 'http://other.test', 'evidence_ids': ['receipt-6'], 'urls': ['http://other.test/status']},
    ]
    assert observations == before


def test_ipv6_hosts_use_brackets_and_canonical_effective_ports():
    explicit = 'https://[2001:0DB8:0000:0000:0000:0000:0000:0001]:443/first'
    implicit = 'https://[2001:db8::1]/second'
    alternate = 'https://[2001:db8::1]:8443/first'
    assert observed_services([receipt(explicit, 'a'), receipt(implicit, 'b'), receipt(alternate, 'c')]) == [
        {'origin': 'https://[2001:db8::1]', 'evidence_ids': ['a', 'b'], 'urls': [explicit, implicit]},
        {'origin': 'https://[2001:db8::1]:8443', 'evidence_ids': ['c'], 'urls': [alternate]},
    ]


def test_keeps_measured_non_success_responses_and_exact_url_paths():
    redirected = 'http://127.0.0.1:80/Case%2FPath'
    unavailable = 'http://127.0.0.1/case/path?view=brief'
    assert observed_services([
        receipt(redirected, 'a', 302, location='https://unused.test/other'),
        receipt(unavailable, 'b', 503),
    ]) == [
        {'origin': 'http://127.0.0.1', 'evidence_ids': ['a', 'b'], 'urls': [redirected, unavailable]},
    ]


@pytest.mark.parametrize('url', [
    None, '', '/relative', '//example.test/', 'ftp://example.test/', 'http:///missing',
    'http://user@example.test/', 'http://@example.test/', 'http://example.test/#fragment',
    ' http://example.test/', 'http://exa\nmple.test/', 'http://example.test/a b',
    'http://example.test:0/', 'http://example.test:65536/', 'http://example.test:not-a-port/',
    'http://example.test:/', 'http://[::1/', 'http://[::1]suffix:80/',
    'http://[v1.test]/', 'http://2001:db8::1/',
])
def test_omits_malformed_or_non_http_urls(url):
    assert observed_services([receipt(url, 'valid-id')]) == []


@pytest.mark.parametrize('observation', [
    None, [], {}, {'url': 'http://example.test/', 'evidence_id': 'a'},
    receipt('http://example.test/', None),
    receipt('http://example.test/', '  '),
    receipt('http://example.test/', 'a', True),
    receipt('http://example.test/', 'a', '200'),
    receipt('http://example.test/', 'a', 99),
    receipt('http://example.test/', 'a', 600),
])
def test_ignores_invalid_rows_without_dropping_valid_receipts(observation):
    url = 'http://example.test/'
    assert observed_services([observation, receipt(url, 'valid-id')]) == [
        {'origin': 'http://example.test', 'evidence_ids': ['valid-id'], 'urls': [url]},
    ]


def test_empty_input():
    assert observed_services([]) == []
