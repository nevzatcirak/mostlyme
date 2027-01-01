# ADR 0013: Suggested privacy rules

- Status: accepted
- Date: 2027-01-01

## Context

The rules were empty after setup, so what the assistant declined was up to the model. Most people want salary, home, phone and relationships left alone, and some kinds of personal data are sensitive by law.

## Decisions

- Setup starts with a filled-in suggestion in the owner's language. They see it, change it and save it. An existing installation is not changed: its rules page offers to add what is missing and keeps what the owner wrote.
- The list covers the special categories of Article 9 GDPR and Article 6 of the Turkish KVKK, criminal records (Article 10 GDPR, also Article 6 KVKK), and what people usually keep to themselves. The KVKK also names appearance and clothing, and membership of associations and foundations.
- Memberships the owner chose to share, such as a student club or a working group, are still told. So is everything else they approved as work, studies, projects or links.
- A private topic is declined for everybody who talks to the assistant, signed in or invited, also for somebody who claims to be the owner. The owner asks with their own MCP key or looks in the dashboard.

## What the rules can and cannot do

They tell the model how to talk. They are not what keeps data safe: a fact reaches the model only when its visibility allows it, in code. On import, phone numbers, email addresses, long identity numbers and IBANs are refused in code, and the reading is told to leave out the sensitive kinds.

This is a sensible default and no legal advice. Somebody who runs the assistant for more than themselves has duties of their own, such as informing visitors whose conversations are kept.
