# ADR 0009: What the graph is made of

Status: accepted. Extends ADR 0002.

## Context

The first core had seven types. A working group of a foundation became an organization of its own, Java stood next to English as a "language", and products, standards and topics were all "skills". We looked for a published model of a person's professional life instead of inventing one.

## What we looked at

| Model | What we took | What we left |
| --- | --- | --- |
| schema.org `Person` | `knowsLanguage` apart from `knowsAbout`, memberships, credentials, awards, events | Most of its properties, which are about addresses and family |
| W3C Organization Ontology | An organization and its units, and membership apart from work | Posts, sites and change events |
| JSON Resume | The sections people expect: work, volunteer, education, awards, certificates, publications, skills, languages, projects | Its flat lists: nothing in it is connected |
| ESCO | Languages apart from other skills, and knowledge apart from skill | Its 14,000 concepts. They describe the labour market, not Keycloak or CAEP |

None of them fits alone, and none knows evidence. They agree on the parts, though, so the parts come from them.

## Decisions

- Fourteen types and twenty-seven relations in `src/shared/ontology.ts`, each with one line that says what it means. The same lines go into the prompt, so the model and the code share one definition.
- New: `group`, `school`, `event`, `award`, `programming_language`, `technology`, `standard`, and `part_of`, `volunteered_at`, `received`, `spoke_at`.
- Code corrects what follows from the words (`fitType`): what somebody speaks is a language, what they studied at is a school, a "working group" is a group, and Java is a programming language.
- Types that are easily taken for one another form a family. A name that exists in the family keeps the type the owner gave it, so a later import does not bring a second Keycloak.
- What cannot be derived is suggested by the model with "Tidy up types" and changed only by the owner. Two entries that end up with one name and type become one. The stricter visibility wins.
- New types can still be proposed. The dashboard shows which facts and quotes a proposal comes from.
- Removing an entry rejects it and everything said about it. It stays away when the source is read again, and it can be undone.

## The person behind the work

Added in 0.15.0: `interested_in`, `supports`, `runs`, `comes_from`, `prefers` and `aims_for`, and for events `took_part_in` and `organized`. No new types: a hobby is a topic, a team is an organization or a group, a page is a project. They come from what the person says about themselves, never from hints, and they wait for approval like everything else. The assistant brings them up only when somebody asks. Family, friends, patients, clients and students are never named.

A reading that looks for more raises `READING` in `knowledge.ts`, so the next refresh reads unchanged sources once more. Uploaded documents are not kept and have to be uploaded again.

## Not done

Exporting the graph as schema.org JSON-LD or JSON Resume is possible with these types and left for later.
