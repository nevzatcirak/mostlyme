# ADR 0011: Social media accounts

- Status: accepted
- Date: 2026-12-31

## Context

The owner has accounts of different kinds. That a travel page exists may be known, its numbers are their own business, and a private account should stay private altogether. With their own key they still want to ask about all of it.

## Decisions

### Three decisions per account
A connected account has three visibilities: that it exists (the link), what was shared there, and its numbers. Each is one of hidden, everyone, signed in or invited. All start hidden, also for an account that everybody knows, and again when it is disconnected and connected anew. A part is never more open than the account itself: the view `account_access` takes the stricter of the two, so every reader gets the same answer.

Order can tell a secret too. Posts are sorted by views only for those who may see the numbers.

### The owner's key opens everything
Over MCP, `list_accounts` and `list_posts` give strangers only what is public. With a key they give every account, private ones included, and say who else may see each part, so that an assistant acting for the owner knows what not to pass on.

The assistant that talks to visitors gets `list_posts` only when this visitor may see something there. It is never told that more exists.

### Instagram through its official API
The owner makes a token for their own professional account and pastes it. For an account one owns or manages this needs no app review. A login flow would need an app secret and a redirect address on every installation, for one login every few years.

- Two kinds of token work: one of the Instagram account (`graph.instagram.com`), and one of a business the account belongs to (`graph.facebook.com`), which Meta gives to newer apps.
- The token must belong to the account that the link names.
- It is stored encrypted, never returned and never logged. Instagram takes it only in the address, so failures of a request carry no address.
- The first kind is renewed every 30 days, whether or not a refresh schedule is set. It ends after 60 days without that.
- We only read. Nothing is posted, liked or answered.

Each refresh reads the newest 300 posts and looks up the numbers of the newest 50. Older ones that are known already stay as they were. Posts are not turned into facts and no model reads them on import.

## Consequences

- Personal Instagram accounts cannot be connected, because Instagram offers no API for them. They stay links, which is enough to keep them for the owner alone.
- What the owner needs to learn from the numbers, such as history, is in ADR 0012.
- Every other site needs a reader of its own. The three visibilities and the two tools stay the same.
