# 0006: The assistant and the dashboard are two apps

Status: accepted

## Context

Both lived on one page. An owner who opened an invitation landed on the dashboard, visitors saw a dashboard's header around a conversation, and an instance on the internet always showed its administration too. Dashboard pages were long columns of forms.

## Decision

**Two addresses.** `/` is the assistant and nothing else, for everybody, the owner included. `/admin` is setup, the owner's sign-in and the dashboard. They share the server, the theme and the parts of an answer, but not a page, and each is loaded on its own.

**A separate port, when wanted.** With `ADMIN_URL` set, the dashboard moves to its own port (`ADMIN_PORT`, 3001 by default), and the public port serves only the assistant, its API and MCP. There, `/admin` and every other API route answer 404, and an owner's session is ignored. The list names what is allowed, so a new route starts closed. The port a request arrived on decides, never a header, because headers can be forged. Each address accepts changes only from its own pages and signs people in through its own callback. A GitHub App or Google client made earlier needs the new callback address added by hand.

**One job per screen.** A page has views, each with its own address after `#`: a list at the side on a wide screen, a strip on a phone. What is needed now and then, such as adding a source or connecting a model, opens in a sheet: at the side on a wide screen, from the bottom on a phone. Conversations are a list beside the open one, and on a phone one or the other. Facts come in groups that can be decided together. Choosing a model and connecting its provider is one form, so there is no half-finished state to explain.

**The conversation fills the screen.** The question box stays at the bottom. What an answer rests on opens beside it, or over it on a phone.

## Consequences

Notifications link to `/admin#conversations`; older links and the GitHub App's old return address are passed on. The visitor's page never loads the dashboard's code when it opens. The files are still public, as they are in this repository: access rules live in the API.
