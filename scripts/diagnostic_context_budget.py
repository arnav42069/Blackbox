#!/usr/bin/env python3
"""Recommend a measured context size from a local budget profile."""

import argparse
import json
from pathlib import Path


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'duplicate JSON object member {key!r}')
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError(f'invalid JSON constant {value}')


def positive_integer(value, name):
    if type(value) is not int or value <= 0:
        raise ValueError(f'{name} must be a positive integer')
    return value


def choose_context(report):
    if not isinstance(report, dict):
        raise ValueError('expected a JSON object')
    if 'prompt_tokens' not in report:
        raise ValueError('missing prompt_tokens')
    prompt_tokens = report['prompt_tokens']
    if prompt_tokens is not None and (type(prompt_tokens) is not int or prompt_tokens < 0):
        raise ValueError('prompt_tokens must be a nonnegative integer or null')

    output_budget = positive_integer(report.get('output_budget'), 'output_budget')
    model_budget = positive_integer(report.get('model_budget_bytes'), 'model_budget_bytes')
    profiles = report.get('profiles')
    if not isinstance(profiles, list) or not profiles:
        raise ValueError('profiles must be a nonempty array')

    required = None if prompt_tokens is None else prompt_tokens + output_budget
    fitting = []
    for index, profile in enumerate(profiles):
        if not isinstance(profile, dict):
            raise ValueError(f'profiles[{index}] must be an object')
        context = positive_integer(profile.get('context'), f'profiles[{index}].context')
        vram = positive_integer(profile.get('provider_vram_bytes'), f'profiles[{index}].provider_vram_bytes')
        if required is not None and context >= required and vram <= model_budget:
            fitting.append(context)
    return min(fitting, default=None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('profile', type=Path, help='local measured budget profile JSON file')
    args = parser.parse_args()
    try:
        with args.profile.open(encoding='utf-8') as stream:
            report = json.load(stream, object_pairs_hook=unique_object, parse_constant=reject_constant)
        context = choose_context(report)
    except (OSError, ValueError, RecursionError) as error:
        parser.exit(1, f'{parser.prog}: {error}\n')
    print(json.dumps({'context': context}))


if __name__ == '__main__':
    main()
