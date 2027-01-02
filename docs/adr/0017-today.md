# 0017: The page "Today"

Status: accepted

## Context

The owner could read every conversation but had no view of what they add up to: what people ask, what the assistant could not answer, and what deserves a reaction.

## Decision

- The model call that writes the summary of a quiet conversation now also notes topics, open questions, a possible opportunity and odd behaviour. No further calls are made, and the page itself only reads what was noted.
- Everything noted is plain text or a word from a fixed list. A reply that is no JSON still counts as a summary. What a visitor wrote can colour a note, but a note triggers nothing.
- An open question can be answered on the spot. The answer goes the way of every other source: facts are taken from it, start hidden and wait for a review. The question itself is only the title and is not read as a source.
- Notes go with their conversation. Only how often a topic came up on a day is kept longer, for 400 days, without who asked.
- Conversations under the owner's own account are not counted.
- "Many more conversations than usual" is arithmetic, not a judgement of the model.
- Long messages are shortened in the middle, and the model is told so. Before, summaries called them cut off.

## Consequences

- After the update, the summaries of the last 30 days are written once more, which costs as many short model calls as there are conversations.
- The same things are available to the owner's own AI tools as `get_overview`.
