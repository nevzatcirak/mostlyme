# 0018: How an answer came about

Status: accepted

## Context

A conversation showed what was said and which facts it cited, but not which model answered, what it looked up, how long that took or why there was no answer. Without that, every change to the assistant is a guess.

## Decision

- Every question gets one record (`traces`) and its steps (`trace_steps`): the small, main or backup model and the tools, each with its time, tokens, the ids of the facts it was given, and whether it failed.
- No words are kept: not what was asked or searched for, no address, no text of a page, nothing a model thought, and not what a provider wrote in an error. The code of an error is ours, or just "failed".
- The record belongs to the question, because a failed answer leaves nothing else behind. It is deleted with the conversation, so the time conversations are kept covers it.
- The owner sees it under each answer as "How this answer came about". Visitors never get it.
- Failing to keep a record never costs an answer.

## Consequences

- Nothing about the answers themselves changes.
- Going back to the version before is possible. It leaves the two tables alone.
- The level of thinking gets a column of its own when there is such a level.
