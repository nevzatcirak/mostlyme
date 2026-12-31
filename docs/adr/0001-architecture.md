# ADR 0001: Architecture

- Status: accepted for the foundation release; later parts are planned and marked as such
- Date: 2026-12-30

## Context

This repository held NEVA, a Java and Spring AI chatbot that answered questions from one CV. It had no owner login, no limits and no streaming, and its GitHub boundaries existed only in the prompt. We want a self-hosted agent that anyone can set up for themselves, that backs its claims with evidence, and that shares different things with different people.

## Decisions

### One TypeScript service
A Hono server and a React app in one package. The agent runtime (LangGraph.js), the interface language (OpenUI) and the official MCP and A2A SDKs are all available in TypeScript. The cost is retiring the Java code, which was small.

### Postgres, or Postgres in-process
`DATABASE_URL` selects a Postgres server. Without it, the same SQL runs on PGlite inside the process, so trying the project needs no database. PGlite allows one process at a time. The knowledge graph will live in the same database: a personal graph is too small to justify a separate graph store.

### Ownership
- The server prints a one-time setup code. Whoever finds the address first cannot take the instance.
- The first account to sign in while holding that code becomes the owner, in one atomic update.
- Sign-in is GitHub or Google. The owner is stored as provider plus permanent account id, never as a username or email, because those change hands.
- User tokens are used once to identify the person, then dropped.

### Repository access is separate from sign-in
GitHub access uses a GitHub App that each owner creates for themselves through the manifest flow. It has read-only `contents` and `metadata`. Two locks apply:

1. GitHub only exposes the repositories the owner selected.
2. MostlyMe keeps every repository `hidden` until the owner sets who may see it. A repository that turns private goes back to `hidden`.

To cover organizations, or to let visitors sign in with GitHub, the App has to be public, which means strangers could install it. Only the account that owns the App is trusted automatically. Any other installation is listed but never read until the owner approves it.

### Secrets
Provider keys, the GitHub private key and OAuth secrets are sealed with AES-256-GCM. The secret's name is authenticated, so values cannot be swapped. The API can set or remove a key but never returns one. A key is deleted when its provider address changes, so it is never sent to a new host.

### Model roles
`main`, `fast` and `fallback`. Empty roles use `main`. A small model takes short questions, classification and summaries; tool use and analysis go to the main model.

### Limits count tokens, not money
Token counts are comparable across providers and need no price table that goes out of date.

## Planned

| Area | Direction |
|---|---|
| Knowledge | Done, see [ADR 0002](0002-knowledge.md). Import from CV, LinkedIn and GitHub into a graph with a fixed core ontology. The model may propose facts and new types; nothing is published without approval. Every fact keeps its source, date, confidence and visibility. |
| Speed | Precomputed cards for common questions. The graph is used for relations and evidence, because walking it on every question would be slower. |
| Agent | Loop, limits and evidence done, see [ADR 0003](0003-chat.md). Answers with components: see [ADR 0004](0004-generative-ui.md). |
| Access | Done for chat and MCP, see [ADR 0003](0003-chat.md). One policy layer for chat, MCP and A2A, with the tiers `public`, `known` and `invited`. |
| MCP | Done, see [ADR 0002](0002-knowledge.md). Public, read-only and without a model inside, so callers pay for their own reasoning. |
| A2A | Signed agent card. Sensitive requests wait for the owner's approval. |
| Records | Done, see [ADR 0003](0003-chat.md). Activity log, conversation summaries, adjustable retention and a notice to visitors. |

## Consequences

- An owner must be able to read the server log once.
- Losing `MOSTLYME_SECRET` (`OPENWHOAMI_SECRET` before the rename, or `data/secret.key`) makes stored keys unreadable, including the OAuth client secret that sign-in needs. An owner who is still signed in can enter them again. Otherwise the original secret has to be restored from a backup.
- Google sign-in needs an OAuth client created by hand, because Google has no equivalent of the manifest flow.
