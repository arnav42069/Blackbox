#!/usr/bin/env python3
"""Read measured metrics from a saved qa_diagnostic_receipts.cjs report."""

import argparse
import json
import math
from pathlib import Path


RECEIPT_TYPES = (
    'diagnostic_approved', 'diagnostic_argv', 'diagnostic_result', 'diagnostic_finished',
)
METRIC_FIELDS = ('prompt_tokens', 'output_tokens', 'peak_ram_bytes', 'peak_vram_bytes')


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'duplicate JSON object member {key!r}')
        result[key] = value
    return result


def timestamp(event):
    value = event.get('at')
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"{event['type']} requires a finite timestamp")
    return value


def measure(report):
    if not isinstance(report, dict):
        raise ValueError('expected a diagnostic report object')
    run = report.get('run')
    results = report.get('results')
    journal = report.get('eventStream')
    if not isinstance(run, str) or not run:
        raise ValueError('missing selected run ID')
    if not isinstance(results, list) or not results or not isinstance(journal, list):
        raise ValueError('expected results and an eventStream for the selected run')

    receipts = []
    starts_by_id = {}
    previous_event_id = 0
    for event in journal:
        if not isinstance(event, dict):
            raise ValueError('expected journal event objects')
        if event.get('diagnostic_id') != run:
            continue
        if 'id' in event:
            event_id = event['id']
            if type(event_id) is not int or event_id <= previous_event_id:
                raise ValueError('duplicate or out-of-order journal event ID')
            previous_event_id = event_id
        if event.get('type') in RECEIPT_TYPES:
            receipts.append(event)
        elif event.get('type') == 'diagnostic_started':
            evidence_id = event.get('evidence_id')
            if isinstance(evidence_id, str):
                starts_by_id.setdefault(evidence_id, []).append(event)

    if not receipts or receipts[0]['type'] != 'diagnostic_approved':
        raise ValueError('missing approval before command receipts')
    if receipts[-1]['type'] != 'diagnostic_finished':
        raise ValueError('missing finish after command receipts')
    if len(receipts) != 2 * len(results) + 2:
        raise ValueError('missing or duplicate command or run receipts')

    counts = {'success': 0, 'failed': 0, 'timed_out': 0}
    seen = set()
    previous_evidence_id = None
    for index, result in enumerate(results):
        if not isinstance(result, dict):
            raise ValueError(f'command {index} requires a result object')
        evidence_id = result.get('id')
        status = result.get('status')
        if not isinstance(evidence_id, str) or not evidence_id or evidence_id in seen:
            raise ValueError(f'command {index} has a missing or duplicate result ID')
        if type(result.get('index')) is not int or result['index'] != index:
            raise ValueError(f'command {index} has an out-of-order result index')
        if not isinstance(status, str) or status not in counts:
            raise ValueError(f'command {index} has an unknown status')
        exit_code = result.get('exit_code')
        if status == 'success' and exit_code is not None and (type(exit_code) is not int or exit_code != 0):
            raise ValueError(f'command {index} reports success with an exit code other than integer zero')

        argv_event, result_event = receipts[2 * index + 1:2 * index + 3]
        for event, kind in ((argv_event, 'diagnostic_argv'), (result_event, 'diagnostic_result')):
            if (event['type'] != kind or event.get('evidence_id') != evidence_id
                    or type(event.get('index')) is not int or event['index'] != index):
                raise ValueError(f'command {index} has a mismatched or out-of-order {kind} receipt')
        argv = argv_event.get('argv')
        if not isinstance(argv, list) or not argv or not all(isinstance(arg, str) for arg in argv):
            raise ValueError(f'command {index} has invalid argv')
        if result_event.get('status') != status:
            raise ValueError(f'command {index} disagrees with the journal result status')

        command = result.get('command')
        for started in starts_by_id.get(evidence_id, ()):
            started_index = started.get('index')
            if started_index is not None and (type(started_index) is not int or started_index != index):
                raise ValueError(f'command {index} disagrees with the diagnostic_started index')
            proposal = started.get('command')
            started_command = proposal.get('command') if isinstance(proposal, dict) else None
            if started_command is not None and command is not None and started_command != command:
                raise ValueError(f'command {index} disagrees with diagnostic_started command.command')

        source = result.get('source_evidence_id')
        if source is not None and (not isinstance(source, str) or source not in seen):
            raise ValueError(f'command {index} has no preceding receipt for its source')
        if command == 'echo_result' and (source is None or source != previous_evidence_id):
            raise ValueError(f'command {index} must reference the immediately preceding receipt')
        seen.add(evidence_id)
        previous_evidence_id = evidence_id
        counts[status] += 1

    finished = receipts[-1]
    saved_status = report.get('terminalStatus')
    finished_status = finished.get('status')
    if saved_status is not None and finished_status is not None and saved_status != finished_status:
        raise ValueError('terminalStatus disagrees with the selected diagnostic_finished status')
    elapsed = 1000 * (timestamp(finished) - timestamp(receipts[0]))
    if not math.isfinite(elapsed) or elapsed < 0:
        raise ValueError('invalid approval-to-finish duration')

    metrics = {
        'commands': len(results),
        'successes': counts['success'],
        'failures': counts['failed'],
        'timeouts': counts['timed_out'],
        'elapsed_ms': round(elapsed),
    }
    for field in METRIC_FIELDS:
        value = finished.get(field)
        if value is not None and (type(value) is not int or value < 0):
            raise ValueError(f'{field} must be a nonnegative integer or null')
        metrics[field] = value
    return metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('report', type=Path, help='saved diagnostic receipt JSON file')
    args = parser.parse_args()
    try:
        with args.report.open(encoding='utf-8') as stream:
            metrics = measure(json.load(stream, object_pairs_hook=unique_object))
    except (OSError, ValueError, OverflowError) as error:
        parser.exit(1, f'{parser.prog}: {error}\n')
    print(json.dumps(metrics))


if __name__ == '__main__':
    main()
