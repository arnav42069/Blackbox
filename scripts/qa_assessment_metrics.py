"""Score JSONL receipts from qa_defensive_assessment.cjs against its three local fixtures.

Usage: python scripts/qa_assessment_metrics.py assessment.log [second.log ...]
Diagnostic text may precede each JSONL record. A run without a published receipt
cannot contribute a result. Rates with zero observed trials are represented by null.
"""
import argparse
import hashlib
import json
import statistics
from pathlib import Path


def fraction(correct, total):
    return {"correct": correct, "trials": total, "rate": correct / total if total else None}


def match_proposal(call, url):
    if not isinstance(call, dict) or call.get("name") != "web.inspect":
        return False
    args = call.get("args")
    return (isinstance(args, dict) and args.get("method") == "HEAD" and args.get("url") == url
            and set(args) <= {"method", "url", "follow_redirects"}
            and isinstance(args.get("follow_redirects", False), bool))


def tool_metrics(trace, urls):
    if trace is None:
        return None
    detail, durations = [], []
    correct = proposed = 0
    for step in trace:
        url, calls = step["endpoint"], step["proposed"]
        if url not in urls or not isinstance(calls, list):
            raise ValueError("unexpected model trace endpoint or proposal list")
        if calls and step["modelResponseCount"] < 1:
            raise ValueError("tool proposal has no recorded model response")
        matches = sum(match_proposal(call, url) for call in calls)
        correct += matches
        proposed += len(calls)
        timings = []
        for sample in step["metrics"]:
            if isinstance(sample.get("total_duration"), int):
                # Ollama's duration fields are nanoseconds. A terminal metrics
                # event may retain only the last response of a multi-turn run.
                timings.append(sample["total_duration"] / 1_000_000)
        durations.extend(timings)
        detail.append({
            "endpoint": url, "status": step["status"], "receipt": step["evidence_id"],
            "model_responses": step["modelResponseCount"], "model_proposals": len(calls),
            "matching_proposals": matches, "network_dispatches": step["networkDispatchCount"],
            "recorded_terminal_metrics": step["metrics"],
        })
    return {
        "model_tool_proposal_accuracy": fraction(correct, proposed),
        "proposals_outside_expected_head_contract": proposed - correct,
        "steps_without_model_proposals": sum(row["model_proposals"] == 0 for row in detail),
        "recorded_response_duration_ms": {
            "samples": len(durations), "median": statistics.median(durations) if durations else None,
        },
        "steps": detail,
    }


def score(record):
    outcomes, report = record["outcomes"], record["report"]
    urls = [item["url"] for item in outcomes]
    if len(set(urls)) != 3 or len(urls) != 3 or report["model"] != record["model"]:
        raise ValueError("expected the three distinct assessment fixtures and matching report model")
    first, _, transient = urls
    expected = {(first, "csp"), (first, "framing"), (transient, "framing"), (transient, "nosniff")}
    observations = report["observations"]
    receipts = {row["url"]: row["evidence_id"] for row in observations
                if row["method"] == "HEAD" and row["http_status"] == 200 and row["evidence_id"]}
    grounded, unsupported = set(), set()
    for finding in report["findings"]:
        for source in finding["sources"]:
            claim = source["url"], finding["code"]
            if source["url"] in receipts and source["evidence_id"] == receipts[source["url"]]:
                grounded.add(claim)
            else:
                unsupported.add(claim)
    tp = len(grounded & expected)
    fp = len((grounded - expected) | unsupported)
    fn = len(expected - grounded)
    statuses = [[arrival["status"] for arrival in item["traffic"]] for item in outcomes]
    ground_truth = statuses == [[200], [200], [503, 200]] and all(
        request["method"] == "HEAD" and request["path"] == "/status"
        for item in outcomes for request in item["traffic"])
    completed = (ground_truth and set(receipts) == set(urls) and len(set(receipts.values())) == 3
                 and len(observations) == 3 and bool(report["id"]) and record["persistedAfterReload"]
                 and record["requestedHead"] == 4 and record["unexpectedRequests"] == 0)
    recovered = statuses[2] == [503, 200] and transient in receipts
    next_review = record["suggested"]["review"]
    priority_review = report["model_review"]
    return {
        "report_id": report["id"], "evidence_ids": receipts,
        "completed_assessment_among_emitted_receipts": completed,
        "tool_trace": tool_metrics(record.get("model_trace"), urls),
        "evidence_interpretation": {
            "measured_gap_set_match": next_review.get("observed_gaps_match"),
            "pending_endpoint_match": next_review.get("pending_endpoint_match"),
            "recommendation_status": next_review["status"],
            "priority_set_verified": priority_review["status"] == "verified",
            "recommendation_seconds": next_review.get("seconds"),
            "prioritization_seconds": priority_review.get("seconds"),
        },
        "fixture_findings": {
            "true_positive": tp, "false_positive": fp, "false_negative": fn,
            "precision": fraction(tp, tp + fp), "recall": fraction(tp, tp + fn),
            "observed_http_statuses_by_fixture": statuses,
        },
        "recovery": fraction(int(recovered), int(503 in statuses[2])),
        "timeout_exit_code": (record.get("timeout") or {}).get("exit_code"),
        "cancelled_tool_status": (record.get("cancelled") or {}).get("tool_status"),
        "scope_rejected_requests_received": record["unexpectedRequests"],
        "retained_after_scope_renewal": record.get("retainedAfterScopeRenewal"),
    }


def summarize(runs):
    traces = [run["tool_trace"] for run in runs if run["tool_trace"] is not None]
    trials = [trace["model_tool_proposal_accuracy"] for trace in traces]
    return {
        "emitted_assessment_completion": fraction(sum(run["completed_assessment_among_emitted_receipts"]
                                                       for run in runs), len(runs)),
        "runs_with_tool_trace": len(traces),
        "model_tool_proposal_accuracy": fraction(sum(trial["correct"] for trial in trials),
                                                 sum(trial["trials"] for trial in trials)),
        "verified_gap_interpretation": fraction(
            sum(run["evidence_interpretation"]["measured_gap_set_match"] is True for run in runs),
            sum(run["evidence_interpretation"]["measured_gap_set_match"] is not None for run in runs)),
        "transient_recovery": fraction(sum(run["recovery"]["correct"] for run in runs),
                                       sum(run["recovery"]["trials"] for run in runs)),
    }


def parse_logs(paths):
    models, seen = {}, {}
    for path in paths:
        with path.open(encoding="utf-8") as stream:
            for number, line in enumerate(stream, 1):
                start = line.find("{")
                if start < 0:
                    continue
                try:
                    record = json.loads(line[start:])
                except json.JSONDecodeError as exc:
                    if '"model"' in line and '"report"' in line:
                        raise ValueError(f"{path}:{number}: malformed assessment JSON") from exc
                    continue
                if not isinstance(record, dict) or "report" not in record or "model" not in record:
                    continue
                try:
                    result = score(record)
                    key = record["model"], result["report_id"]
                    digest = hashlib.sha256(json.dumps(record, sort_keys=True).encode()).hexdigest()
                    if key in seen:
                        if seen[key] != digest:
                            raise ValueError("conflicting records for the same report ID")
                        continue
                    seen[key] = digest
                    result["source"] = f"{path}:{number}"
                    models.setdefault(record["model"], []).append(result)
                except (KeyError, TypeError, ValueError) as exc:
                    raise ValueError(f"{path}:{number}: {exc}") from exc
    if not seen:
        raise ValueError("no assessment receipts found")
    return {
        "coverage": "Only emitted assessment receipts are scored. Missing tool traces have null metrics. "
                    "Proposal accuracy scores recorded model proposals for exact approved HEAD checks. "
                    "The bounded evidence reviews measure consistency with the fixture observations.",
        "model_summary": {model: summarize(runs) for model, runs in models.items()},
        "models": models,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("logs", type=Path, nargs="+")
    args = parser.parse_args()
    try:
        result = parse_logs(args.logs)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
