# ADR 0008: Links and Medium articles

- Status: accepted
- Date: 2026-12-31

## Context

People are found in several places, and what they publish says more than a CV. Reading other sites from a server brings two risks: being sent to addresses inside the owner's network, and text written to mislead a model.

## Decisions

### A link is not a fact
A link has an address and a visibility, nothing else. The owner states it, so there is no evidence to review. Only https addresses on public names are taken. The site is recognised from the address, never asked for.

Visitors see the links they may see on the assistant's page. In an answer, an address can be opened only when it is one of these or the source of a cited fact, because a model can be talked into writing any other.

### Only Medium is read, through its feed
The server builds the address from the account name (`medium.com/feed/@name`) and does not follow redirects, so nothing the owner or an article writes can send it elsewhere. The feed holds the full text of the latest public articles. General websites would need rendering and protection against internal addresses, so they stay links for now.

LinkedIn, X and Instagram do not offer their content this way. LinkedIn and X are links only, for Instagram see ADR 0011.

### Each article is its own source
Title, date and address come from the feed without a model. The model adds one description, the topics, and what the author says about their own work. Code drops everything else: an article about a technology says nothing about its author.

- An article proves that it was written and what it covers (`linked`).
- What its author says about themselves in it stays `self_declared`, with a link to where they said it.
- An article is named as a source only to those who may know that the owner wrote it.

An article that did not change since it was read is skipped, so reading again costs nothing. The text itself is not kept, only a digest and the quotes.

## Consequences

- Medium lists only the latest articles in a feed, about ten. Older ones can be added as documents.
- An account whose feed redirects to its own domain cannot be read.
- Links and articles are independent: removing a link keeps what was read, and removing a source lets the next reading bring it back.
