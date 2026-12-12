"""Display historical receipts without reopening files or replaying tools."""
from datetime import UTC, datetime
import re

from ..storage.files import clean_text
from ..tools.base import ToolResult


def workspace_history(db, sid, rid, instruction):
    match = re.fullmatch(r'/history(?:[ \t]+(.*))?', instruction.strip(), re.DOTALL)
    if not match:
        return None
    path = (match[1] or '').strip()
    if not path or len(path) > 512 or any(ord(c) < 32 for c in path):
        return 'Usage: /history <exact workspace path>'
    # Filter by validated path before applying the bounded fallback for bad records.
    rows = db.rows("""
        SELECT t.id, t.run_id, t.ended_at, t.output_json
        FROM tool_events t JOIN runs r ON r.id = t.run_id
        WHERE r.session_id = ? AND r.id != ? AND t.tool_name = 'workspace.read'
          AND t.status = 'success' AND t.ended_at IS NOT NULL
          AND CASE WHEN json_valid(t.output_json) THEN
              json_extract(t.output_json, '$.validated_arguments.path') = ?
              AND json_type(t.output_json, '$.ok') = 'true'
              AND json_type(t.output_json, '$.truncated') = 'false' END
        ORDER BY t.ended_at DESC, t.rowid DESC LIMIT 8
    """, (sid, rid, path))
    for row in rows:
        try:
            result = ToolResult.model_validate_json(row['output_json'], strict=True)
            timestamp = datetime.fromtimestamp(row['ended_at'], UTC).isoformat(timespec='seconds')
        except (ValueError, TypeError, OverflowError, OSError):
            continue
        if (not result.ok or result.truncated or result.error or result.denied_reason
                or (result.validated_arguments or {}).get('path') != path):
            continue
        content = clean_text(result.stdout)
        excerpt = content[:1500]
        label = 'Excerpt (first 1500 characters)' if len(content) > 1500 else 'Recorded content'
        # Indent every line so stored Markdown cannot close a fenced block.
        block = '\n'.join('    ' + line for line in (path + '\n' + (excerpt or '[empty file]')).splitlines())
        return (f'Historical workspace.read at {timestamp}. Current contents are unverified. '
                'Request a fresh read to check them.\n\n'
                f'Receipt `{row["id"]}` · Run `{row["run_id"]}`\n\n'
                f'{label} (path on first line)\n\n{block}')
    return 'No complete successful read found for this exact path in this session. Current contents are unverified.'
