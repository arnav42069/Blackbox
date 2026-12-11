"""Keep structured tool messages valid after cancellation or early policy stops."""
import json


def complete_tool_messages(group):
    result = []
    i = 0
    while i < len(group):
        message = group[i]
        if message.get('tool_calls'):
            observations = []
            j = i + 1
            while j < len(group) and group[j]['role'] == 'tool':
                observations.append(group[j])
                j += 1
            remaining = list(observations)
            valid_calls, matched_observations = [], []
            for call in message['tool_calls']:
                name = call['function']['name']
                match = next((m for m in remaining if m.get('tool_name') == name), None)
                if match is not None:
                    valid_calls.append(call)
                    remaining.remove(match)
                    matched_observations.append(match)
            if valid_calls:
                result.append({**message, 'tool_calls': valid_calls})
                result.extend(matched_observations)
            elif message.get('content'):
                result.append({'role': 'assistant', 'content': message['content']})
            i = j
        elif message['role'] != 'tool':
            result.append(message)
            i += 1
        else:
            i += 1
    return result


def bound_context(messages, num_ctx):
    # Conservative character budget; keep the current user and structured call/result pairs.
    budget = max(4000, min(24000, num_ctx * 2))
    def message_cost(message):
        return len(message.get('content', '')) + len(json.dumps(message.get('tool_calls', [])))

    result = list(messages)
    costs = [message_cost(message) for message in result]
    total = sum(costs)
    users = [index for index, message in enumerate(result) if message['role'] == 'user']
    if users and total > budget:
        first, start = users[0], users[0]
        for next_user in users[1:]:
            total -= sum(costs[start:next_user])
            start = next_user
            if total <= budget:
                break
        result = result[:first] + result[start:]
    if total > budget:
        # Older observations remain attributable, but their raw content need not fill context forever.
        for i,m in enumerate(result):
            if m['role'] == 'tool' and len(m.get('content', '')) > 1600:
                try:
                    record = json.loads(m['content'])
                    record['stdout'] = record.get('stdout', '')[:600]
                    record['stderr'] = record.get('stderr', '')[:200]
                    record['evidence'] = [{'excerpt': json.dumps(record.get('evidence', []))[:500]}]
                    record['context_compacted'] = True
                    result[i] = {**m, 'content': json.dumps(record)}
                except ValueError:
                    result[i] = {**m, 'content': m['content'][:1500]}
                total += message_cost(result[i]) - message_cost(m)
                if total <= budget:
                    break
    return result
