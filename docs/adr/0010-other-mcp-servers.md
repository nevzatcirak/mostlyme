# ADR 0010: Other MCP servers and Code Mode

Status: proposed. Nothing of this is built yet.

## Context

The owner wants to feed the assistant from other MCP servers, and asked whether MostlyMe should hand their tools on in the way of Cloudflare's Code Mode: two tools, `search` and `execute`, where the model writes code that runs in a sandbox and only the result enters its context.

## Two different things

**Learning from another server.** An MCP server becomes one more source, like a Medium account: the owner connects it, picks the read-only tools and their arguments, and the results are read into proposals with quotes. It refreshes like the others. No code runs, and visitors never reach the other server.

**Passing tools on.** With the owner's key, one address could offer everything the owner has connected. Here Code Mode helps, because every connected server adds its definitions to the context.

## Proposal

1. Build the first. It fits what exists: sources, digests, review, refresh.
2. Keep our own tools as they are. Measured at 0.13.0: 12 definitions with a key, about 5,500 characters, and 6 without, about 1,700. Code Mode would add a sandbox and save next to nothing.
3. Add `search` and `execute` only when tools are passed on, and only behind the owner's key. Visitors and the assistant's own chat never get them.

## If it is built

- Cloudflare runs the code in Dynamic Workers, which exist only on their platform. MostlyMe runs on the owner's server, so QuickJS compiled to WebAssembly is the candidate. It has no network and no files, and memory and time can be limited. `node:vm` is no security boundary.
- The code reaches other servers only through functions we hand in. Keys stay outside.
- Tools that change something need the owner's approval for each call.
- What another server returns is data, never instructions.
