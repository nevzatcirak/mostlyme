# 0007: Requests to the owner, and the owner's own access over MCP

Status: accepted

## Context

Visitors want to meet the owner or leave a message, and the assistant could only point to a contact. The owner wants to hear of it, decide, and ask about it from their own AI tools. MCP was open to everybody or to nobody, and showed only public facts.

## Decision

**The assistant offers, the visitor sends, the owner decides.** The model has one tool, and all it does is show a form filled with what the visitor said. The form is drawn from an event of the server, not from the model's text. Only the visitor's own click stores a request, so a misled model can neither invent one nor send personal data. The model is told never to promise a time or an answer.

**Name and email address.** Both are needed for an answer. The form asks for them, never the model, so they do not have to pass through a conversation. Somebody who signed in with Google is not asked for the address again. GitHub gives us only the account name, so there it is asked for. Each conversation can send few requests a day. A request belongs to its conversation and is deleted with it.

**The answer goes out by email.** Accepting can carry a time, and then the mail has a calendar entry for the visitor and one for the owner. Mail goes to an address a stranger typed, so it is sent only as part of an answer the owner gives, to one strictly checked address, as plain text. Without a mail server the answer is kept, shown to the visitor in the chat, and the dashboard says that no mail was sent. A request is notified at once, also when conversations are collected into a daily summary.

**Keys for the owner's tools.** A key made in the dashboard opens everything the owner approved, hidden facts included, plus requests and conversations, and lets a tool record an answer. Without a key, a caller sees what is public, and only if that is switched on. A wrong key is refused instead of being treated as a stranger. Only a hash is stored, a key is shown once, can be removed at any time, and its use is written to the activity log under its name. We chose a key over OAuth because it works today with command line tools and needs no second sign-in service; OAuth can be added beside it for clients that cannot send a header (done since, see ADR 0016).

**It speaks as an assistant.** The instructions ask for the manner of a person who works for the owner, and forbid words about its own workings. The rules on evidence are unchanged: notes stay on every claim, and it says that it is an AI when asked.

## Consequences

A key is as good as the dashboard for reading, so it works on the public address too and has to be kept like a password. Text from visitors reaches the owner's tools; the server tells them that it is information, not instructions, but how a tool treats it is up to that tool.

## Later: read, done and deleted

The badge counts open requests the owner has not opened, not the ones without an answer: a number that reading does not change says nothing new. What waits for an answer has its own group in the list. "Done" closes a request without a mail, for what was settled elsewhere. Deleting removes the name, address and text at once; the conversation stays until it is deleted or its retention ends. An answer given before is not changed by closing.
