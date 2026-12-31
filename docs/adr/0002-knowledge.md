# ADR 0002: Knowledge graph and public MCP

- Status: accepted
- Date: 2026-12-30

## Context

The assistant needs to know about its owner without inventing anything, and it has to share different things with different people. Models make mistakes, and a CV or README can contain text written to mislead them.

## Decisions

### A small property graph in Postgres
Entities (person, organization, project, skill and so on) are linked by facts. A fact has a relation, an entity or a text value, dates, a confidence and at least one piece of evidence. Types and relations start from a fixed core. A model may propose new ones, and facts that use them cannot be approved until the owner allows them.

A personal graph has hundreds of facts, not millions, so plain SQL is enough. We do not use graph-wide summaries or a graph database.

### The map is drawn from the same facts
The dashboard shows the graph around the owner: first by type, then one type, then one entry with its neighbours. It draws at most ten circles at a time, because a whole graph on one screen shows only that there is a lot. `graph.ts` decides what to draw from the facts the dashboard already has, so there is no graph library and no extra request. Everything in the picture is also in the lists under it. Only the owner sees it.

### Code checks the evidence, not the model
The model returns facts with a word-for-word quote. Code drops a fact when the quote is not in the source, when it names something the source never mentions, or when it or its quote carries an email address or phone number. This also limits what a hostile document can do: the model has no tools, and the worst outcome is a proposal the owner sees next to its quote.

Repository names, descriptions, addresses and languages come straight from GitHub, without a model.

### One place decides who sees what
The database views `entity_access` and `fact_access` compute a rank. A fact is as restricted as the strictest of: its own visibility, both of its ends, and its most open source. Everything served to others goes through `reader.ts`, which takes a viewer rank and always joins these views.

- New facts and entities are proposals that nobody but the owner sees.
- Approving a fact never widens an entry that was already decided.
- A hidden, unshared or deleted repository counts as hidden, so losing access never exposes anything.
- Hidden repositories are not read at all.

### Three kinds of evidence
`linked` has a source the viewer may open. `private_source` rests on a repository the viewer may not see, which is never named. `self_declared` comes only from a document, because a CV is a claim about its own author.

### Little is stored
Uploaded files and their text are not kept, only the quotes behind each fact.

### MCP without a model
The endpoint is stateless, read-only, off by default and limited to 60 calls a minute per caller. It serves the rank "everyone". Since no model runs, strangers cannot spend the owner's tokens.

## Consequences

- Extraction quality depends on the main model. Weak models find less, but what they invent is still dropped.
- The quote check proves that the source says something, not that the model read it correctly. That is why the owner reviews every fact.
- Scanned PDFs have no text and are refused.
- Imports run inside the server process. A restart interrupts them, and they are then shown as failed.
