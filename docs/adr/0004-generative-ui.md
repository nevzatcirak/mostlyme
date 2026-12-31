# ADR 0004: Answers with components (OpenUI)

Status: accepted

## Context

Some answers are better as a timeline, cards or a table than as prose. The model's output is untrusted, so whatever draws it must only draw what we allow, and every claim in it must still rest on facts the model was really given. We use OpenUI Lang (`@openuidev/lang-core` and `@openuidev/react-lang`, 1.4.3).

## Decisions

### A fixed library, written once
`src/shared/answer.ts` defines the components: `Timeline`, `Projects`, `CompareTable`, `Skills`, `Match`, `FollowUps` and the root `Answer`, with their sub-components. The server builds the library from it (to write the prompt's signatures) and the browser builds the same one with renderers (`src/web/components.tsx`). No other component exists: unknown names are dropped by the parser. We define no actions, functions, queries or tools, and pass no tool provider, so a program cannot run anything or fetch anything. The renderers return our own elements with our own classes from `style.css`, and OpenUI's theme is not used.

### Plain text stays the answer
Text is the normal answer. A component sits in a fenced block (` ```openui-lang `) after a short introduction, and the prompt asks for one only when it is worth it. The fence format is OpenUI's own inline mode. We did not use its inline prompt, which is written for dashboards.

### Evidence inside components
Every component with a claim has a `facts` list of ids. `Citations` (now `src/server/citations.ts`) checks them:

- Text is checked as before, holding back an unfinished `[f12]`.
- A fenced block is held back until it is whole, then every string literal in it is read the way OpenUI's tokenizer reads it (both quote styles, escapes including \\u0066-style ones) and any literal that is an id the model was not given is replaced by an empty string. Ids written as `[f12]` inside a sentence are checked like text. The ids that pass become the answer's notes, numbered in the order they appear.
- A fence that is cut at any place, also in its opening line, is held; a block that never closes is checked and delivered as it is at the end.
- The browser gets the facts only from the server's list, so an id built in some other way (OpenUI has built-in functions that join strings) points at nothing and shows nothing.
- When another model takes over, what the first one left unfinished is dropped (`reset`). The rule that a backup only takes over before the first words is unchanged: a block that was held back has not been said.

Cost: a block appears when it is complete, not piece by piece. Text before it streams as before.

### Job descriptions
`Match` puts the requirements of a job next to what is known. One tool, `match_requirements`, looks all of them up in one call, as far as this visitor may see. The browser shows a requirement as met only when a delivered fact backs it, whatever the model wrote. For the rest the assistant offers to ask the owner. There is no score and no verdict: the assistant does not decide who fits.

### Evidence is for the owner
A visitor talks to an assistant, not to an audit. They see no numbers, no "evidence" and no graph, only the answer and the public addresses that belong to it. The owner reads the same conversation in the dashboard with every note. The checks stay where they were: ids are verified on the server, and an entry in a component that no fact backs is left out for a visitor and marked for the owner.

A map of connections was tried in answers and taken out again for this reason. It stays in the dashboard.

### Links
The model never writes an address. A project's `link` is the id of a fact. The browser looks that fact up in the answer's facts and uses its link, or the address of its evidence, and only if it is http or https. Otherwise the text is shown as text. Other strings are text: no markup, no styles, no images.

### Failure is readable
Broken, cut-off or unknown code is parsed with OpenUI's permissive parser. Without a root, the words in the block are shown as a list. With errors, what can be drawn is drawn and the words are offered under "Part of this could not be drawn". A component that throws is caught and shows the same list. The stored text is what the model wrote after checking, so a reload draws the same.

### Size
The OpenUI runtime is loaded only when an answer holds a block (`React.lazy`). Before: JS 370.33 kB, 112.16 kB gzip, CSS 2.90 kB gzip. After: main JS 386.13 kB, 117.19 kB gzip; the component chunk 113.56 kB, 39.28 kB gzip, fetched on demand; CSS 3.21 kB gzip.

### Content-Security-Policy
Not changed. The built component chunk has no `eval` or `new Function` (zod is set to `jitless` as before). React sets styles through the DOM, which the policy allows. The runtime sends nothing anywhere.

## Limits

- Ids are proved to exist and to have been read, not to support the sentence next to them.
- OpenUI's `postinstall` reports each installation to its makers. `.npmrc` switches install scripts off for this repository, in the Docker build too. Its runtime telemetry is off unless somebody turns it on.
- The built-in functions (`@Count` and so on) stay accepted by the parser. They cannot reach data or the network, and ids they build resolve to nothing.
- The table becomes stacked rows under 760 px.
- An entry whose ids are all missing or invented is marked "No evidence" for the owner and left out for visitors.
