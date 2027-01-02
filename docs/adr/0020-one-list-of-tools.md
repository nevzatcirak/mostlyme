# 0020: One list of tools

Status: accepted

## Context

The assistant's tools and those of the MCP addresses were written down in two places. A change to access or wording had to be made twice.

## Decision

- `src/server/tools.ts` holds every tool once: its name, input, what it does, and in which places it is offered: the assistant's chat, MCP for everyone, MCP with the owner's key.
- A place that is not named does not have the tool. What belongs to the owner needs the owner's context to run at all.
- Tools only read unless they say otherwise.
- What a tool may see is still decided by the `Reader` it is given, not by the list.
- Wording and input may differ by place, because a visitor's assistant and the owner's AI app need different hints. `read_page` and `offer_request` stay with the assistant: they belong to one answer and have no meaning elsewhere.

## Consequences

- Names, descriptions and inputs are the same as before.
- Tools of other MCP servers, when they come, go through the same list.
