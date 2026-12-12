"""Bounded model proposals. Decoding and validation never dispatch actions."""

import json
import math
from collections.abc import Callable
from typing import TypeVar

from pydantic import BaseModel

from .ollama_client import OllamaClient, OllamaError, rejects_response_format


Proposal = TypeVar('Proposal', bound=BaseModel)


class InvalidStructuredOutput(ValueError):
    """The provider returned no usable, schema-valid proposal."""


def _unique_fields(pairs):
    fields = {}
    for key, value in pairs:
        if key in fields:
            raise InvalidStructuredOutput('Duplicate JSON field.')
        fields[key] = value
    return fields


def _invalid_constant(_value):
    raise InvalidStructuredOutput('Nonfinite JSON number.')


def _finite_float(value):
    number = float(value)
    if not math.isfinite(number):
        raise InvalidStructuredOutput('Nonfinite JSON number.')
    return number


def decode_structured_response(response, proposal_type: type[Proposal]) -> Proposal:
    """Accept one complete JSON object conforming to the supplied schema."""
    if (not isinstance(response, dict) or response.get('error')
            or response.get('done', True) is not True
            or response.get('done_reason') not in (None, 'stop')):
        raise InvalidStructuredOutput('The provider did not finish the structured response.')
    message = response.get('message')
    if (not isinstance(message, dict) or message.get('role', 'assistant') != 'assistant'
            or message.get('tool_calls') not in (None, [])):
        raise InvalidStructuredOutput('Expected an assistant response containing only the requested JSON proposal.')
    content = message.get('content')
    if not isinstance(content, str) or len(content) > 24_000:
        raise InvalidStructuredOutput('Expected a bounded JSON proposal.')
    try:
        decoded = json.loads(content, object_pairs_hook=_unique_fields,
                             parse_constant=_invalid_constant, parse_float=_finite_float)
        if not isinstance(decoded, dict):
            raise InvalidStructuredOutput('Expected a JSON object.')
        return proposal_type.model_validate(decoded, strict=True)
    except InvalidStructuredOutput:
        raise
    except (ValueError, RecursionError):
        raise InvalidStructuredOutput('Response did not match the JSON proposal schema.') from None


async def request_structured_output(
    ollama: OllamaClient,
    model: str,
    messages: list[dict],
    proposal_type: type[Proposal],
    *,
    max_attempts: int,
    validate: Callable[[Proposal], Proposal],
    prepare: Callable[[list[dict]], list[dict]] | None = None,
) -> tuple[Proposal, dict[str, int]]:
    """Request and validate a proposal under one shared attempt budget."""
    request_messages = list(messages)
    schema = proposal_type.model_json_schema()
    response_format = schema
    usage: dict[str, int] = {}
    for attempt in range(1, max_attempts + 1):
        attempt_messages = prepare(request_messages) if prepare else list(request_messages)
        try:
            response = await ollama.chat(model, attempt_messages, response_format=response_format, temperature=0)
        except OllamaError as error:
            if response_format is None or not rejects_response_format(error):
                raise
            if attempt == max_attempts:
                raise InvalidStructuredOutput('This model rejected structured output and no planning attempts remain.') from None
            response_format = None
            request_messages.append({'role': 'user', 'content': (
                'Return exactly one JSON object matching this schema. Do not use markdown or tool calls. '
                + json.dumps(schema, separators=(',', ':'))
            )})
            continue

        if isinstance(response, dict):
            for field in ('prompt_eval_count', 'eval_count'):
                count = response.get(field)
                if type(count) is int and count >= 0:
                    usage[field] = usage.get(field, 0) + count
        try:
            return validate(decode_structured_response(response, proposal_type)), usage
        except ValueError as error:
            if attempt == max_attempts:
                raise
            feedback = ('Return a single complete JSON object matching the proposal schema.'
                        if isinstance(error, InvalidStructuredOutput) else str(error))
            request_messages.append({'role': 'user', 'content': feedback})
    raise InvalidStructuredOutput('No planning attempts remain.')
