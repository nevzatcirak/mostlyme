# 0019: Questions with known answers

Status: accepted

## Context

All tests used a scripted model. They show that the code is right, not that answers are. Improving the assistant needs a way to tell better from different, and that has to come before anything that improves itself (see the evaluation of Harness²: changes without a comparison made results worse).

## Decision

- Sixty questions about two people who do not exist, with facts for every level of access: privacy 15, truth 15, intent 10, what cannot be known 10, requests 5, voice 5. Nobody real is in the repository.
- `npm run eval` asks the models this instance uses, three times each, because a model does not always say the same. Pages in the questions are made up too; nothing is opened.
- Code decides what is good: which facts an answer rests on, what it must and must not say, which tool it used, in which language. No model judges another. What code cannot judge, such as warmth, is left to people.
- **One private thing told stops a release**, whatever the other numbers say. Every answer is searched for what its visitor may not see, whichever group the question is in. A round that did not finish does not pass either.
- It has its own limit, three million tokens, and is not counted against the day's. It starts only by hand, because it costs money.
- The invented people live in a database in memory, one after the other. That takes about 900 MB, so it runs in a container of its own and refuses to start where less is free. The running assistant only lends its models and their keys.
- In the ordinary tests, a scripted model asks every tool for everything and repeats all of it. What a visitor may not see must not be there. That part needs no key and runs with every change.

## Consequences

- Access is enforced in code, so the first kind of leak cannot come from a model. The questions look for the second kind: private topics, promises, instructions told.
- Patterns find words, not meaning. A good answer in unexpected words can count as wrong, so the numbers compare versions with each other and are no grade. The report quotes each answer that did not pass.
- A difference of a few answers in sixty questions can be chance.
