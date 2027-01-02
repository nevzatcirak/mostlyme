# 0016: Connecting apps by signing in

Status: accepted

## Context

ChatGPT does not accept API keys for an MCP server. It wants OAuth, so the owner could not use their own access there (ADR 0007).

## Decision

- The instance is its own OAuth 2.1 authorization server: authorization code with PKCE (S256), public clients, one scope, `owner`. An app gets the same access as a key.
- Only the owner can agree, signed in to the dashboard, on a page that names the app and the address it sends people back to. An address we do not know is shown with a warning, because anybody can register an app under any name.
- Registration is open, as ChatGPT needs it, and stores nothing. The `client_id` is the sealed registration itself, and the request that waits for the owner travels the same way.
- People are sent back only to a registered `https` address, or to a program on the same computer. Every answer carries `iss`. A faulty request is sent back only to addresses we know, so that our own address cannot hide a link to somebody else's.
- A code works once and for two minutes. An access token lasts an hour, a refresh token 60 days and is replaced at every use. Using a replaced one later than a minute after cuts the app off. Only hashes are stored.
- Connected apps stand in the list of keys and can be removed there, which ends their access at once.
- The owner's address is `/mcp/owner`. It always asks for a sign-in. At `/mcp` a program without one is answered as a stranger while public access is on, and some programs then never offer to sign in.
- Without a key and with public access off, `/mcp` now answers 401 and says where to sign in, where it used to answer 404.

## Consequences

- The metadata names the dashboard's address, since the owner has to agree there. That address was never a secret: what protects the dashboard is the sign-in.
- Changing `MOSTLYME_SECRET` makes apps connect again.
