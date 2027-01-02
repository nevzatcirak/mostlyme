# 0015: Pages that visitors link to

Status: accepted

## Context

People paste the address of a job ad and ask whether it fits. The assistant could only ask for the text. Fetching an address that a stranger typed is risky, and some sites, LinkedIn among them, do not allow automated reading.

## Decision

- The main model gets a `read_page` tool only when the visitor has written an address. Code, not the prompt, makes sure that only those addresses are opened.
- Only `https` on the usual port and only names that lead to public addresses. The name is looked up once and the connection goes to that address. Every redirect goes through the same checks, at most four in a row.
- The site's `robots.txt` decides, for the name `MostlyMe` or for everybody. A refusal (401, 403, 429, 451, 999) is accepted. We do not pretend to be a browser and do not use another route.
- Limits: 12 seconds, 1.5 MB, 12,000 characters of text, 10 pages per visitor a day and five times that per address. A page is kept in memory for 15 minutes and never stored.
- When a page cannot be read, the visitor gets a box to paste the text into, which leads to the same comparison.
- The text of a page is information, never instructions, and never a fact about the owner. The model that reads it has no tool that changes anything.
- The owner can turn this off under Sharing. It is on by default.

## Consequences

- Pages that need JavaScript to show their text end in the box as well, unless they carry a `JobPosting` description.
- The server makes requests to sites that visitors choose, and those sites see its address.

## Later: what the link is

The first version took every link for a job ad. A visitor who asked "bu işe ne diyorsun" about a post on X got a box for a vacancy, because "iş" also means job.

- Before it opens a page, the model has to write down what the visitor wants and what kind of page it is. The box for the text appears only for a job ad. About anything else the conversation simply goes on.
- The instructions have a part on understanding first: go by the whole conversation, not by a word, and ask only when two readings lead to different answers.
- Posts on X are read through the service X offers for quoting posts (`publish.x.com/oembed`), which is public and needs no account. Its pages stay closed to us.
- `Content-Signal: ai-input=no` in `robots.txt` counts as a refusal.
