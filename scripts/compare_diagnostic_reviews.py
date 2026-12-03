#!/usr/bin/env python3
"""Compare paired model reviews from a frozen local JSONL file."""

import argparse
import json
import math
import re
from decimal import Decimal
from pathlib import Path
from statistics import median


ARMS = ('raw', 'blackbox')
MATCH_FIELDS = ('input_sha256', 'model', 'num_ctx', 'max_output_tokens', 'expected')
TOKEN_FIELDS = ('prompt_tokens', 'output_tokens')
SHA256 = re.compile(r'[0-9a-fA-F]{64}')


def exactly_equal(left, right):
    if type(left) is not type(right):
        return False
    if isinstance(left, dict):
        return left.keys() == right.keys() and all(
            exactly_equal(value, right[key]) for key, value in left.items()
        )
    if isinstance(left, list):
        return len(left) == len(right) and all(
            exactly_equal(first, second) for first, second in zip(left, right)
        )
    return left == right


def validate(row):
    if not isinstance(row, dict):
        raise ValueError('expected an observation object')
    for field in ('case_id', 'model'):
        value = row.get(field)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f'{field} must be a nonempty string')
    for field in ('input_sha256', 'model_digest', 'prompt_sha256'):
        digest = row.get(field)
        if digest is None and field != 'input_sha256':
            continue
        if field == 'model_digest' and isinstance(digest, str):
            digest = digest.removeprefix('sha256:')
        if not isinstance(digest, str) or not SHA256.fullmatch(digest):
            raise ValueError(f'{field} must be a SHA-256 digest with 64 hexadecimal characters')
    for field in ('num_ctx', 'max_output_tokens'):
        value = row.get(field)
        if type(value) is not int or value <= 0:
            raise ValueError(f'{field} must be a positive integer')
    if row.get('arm') not in ARMS:
        raise ValueError('arm must be raw or blackbox')
    if not isinstance(row.get('expected'), dict):
        raise ValueError('expected must be an object')
    if 'reported' not in row or (row['reported'] is not None and not isinstance(row['reported'], dict)):
        raise ValueError('reported must be an object or null')
    if type(row.get('deterministic_accepted')) not in (bool, type(None)):
        raise ValueError('deterministic_accepted must be a boolean or null')
    for field in TOKEN_FIELDS:
        value = row.get(field)
        if value is not None and (type(value) is not int or value < 0):
            raise ValueError(f'{field} must be a nonnegative integer or null')
    latency = row.get('latency_ms')
    if latency is not None and (type(latency) not in (int, Decimal) or not math.isfinite(latency) or latency < 0):
        raise ValueError('latency_ms must be a finite nonnegative number or null')


def invalid_constant(value):
    raise ValueError(f'{value} is not a JSON number')


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'duplicate JSON object member {key!r}')
        result[key] = value
    return result


def compare(lines):
    cases = {}
    for line_number, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line, parse_float=Decimal, parse_constant=invalid_constant,
                             object_pairs_hook=unique_object)
            validate(row)
            observations = cases.setdefault(row['case_id'], {})
            arm = row['arm']
            if arm in observations:
                raise ValueError(f"duplicate {arm} observation for case {row['case_id']!r}")
            observations[arm] = row
        except (ValueError, ArithmeticError) as error:
            raise ValueError(f'line {line_number}: {error}') from error

    if not cases:
        raise ValueError('no paired observations')
    for case_id, observations in cases.items():
        if len(observations) != len(ARMS):
            raise ValueError(f'case {case_id!r} is missing a pair member')
        raw, blackbox = (observations[arm] for arm in ARMS)
        for field in MATCH_FIELDS:
            if not exactly_equal(raw[field], blackbox[field]):
                raise ValueError(f'case {case_id!r} has mismatched {field}')
        raw_digest, blackbox_digest = raw.get('model_digest'), blackbox.get('model_digest')
        if raw_digest is not None and blackbox_digest is not None and raw_digest != blackbox_digest:
            raise ValueError(f'case {case_id!r} has mismatched model_digest')

    summary = {'pairs': len(cases)}
    for arm in ARMS:
        rows = [observations[arm] for observations in cases.values()]
        arm_summary = {'correct': sum(exactly_equal(row['expected'], row['reported']) for row in rows)}
        for field in TOKEN_FIELDS:
            values = [row.get(field) for row in rows]
            arm_summary[field] = None if None in values else sum(values)
        latencies = [row.get('latency_ms') for row in rows]
        arm_summary['median_latency_ms'] = None if None in latencies else float(median(latencies))
        summary[arm] = arm_summary
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('observations', type=Path, help='frozen model-review JSONL file')
    args = parser.parse_args()
    try:
        with args.observations.open(encoding='utf-8') as stream:
            summary = compare(stream)
    except (OSError, ValueError, ArithmeticError, RecursionError) as error:
        parser.exit(1, f'{parser.prog}: {error}\n')
    print(json.dumps(summary))


if __name__ == '__main__':
    main()
