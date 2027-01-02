<p align="center"><img src="docs/images/banner.png" alt="MostlyMe: a terminal where whoami is answered with mostly me, the rest is AI" width="100%"></p>

<h1 align="center">MostlyMe</h1>

<p align="center"><b>Mostly you. The rest is AI.</b></p>

<p align="center"><b>Your CV can't answer questions. Your agent can.</b><br>
Build a self-hosted AI agent that represents you, backs its claims with evidence, and knows what to share with whom.</p>

<p align="center">
<a href="https://github.com/nevzatcirak/mostlyme/actions/workflows/ci.yml"><img src="https://github.com/nevzatcirak/mostlyme/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-0b5a5e" alt="Apache-2.0 license"></a>
<a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-0b5a5e" alt="Pull requests welcome"></a>
</p>

<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe</a></p>

> [!NOTE]
> **Early days.** Today you can set it up, teach it about yourself, and let people chat with it and AI assistants ask it over MCP. You can read those conversations and get notified about new ones. Agents talking to agents come next. See the [roadmap](#roadmap).

## Why

People who want to know you skim a CV and guess the rest. MostlyMe gives them an agent to ask instead. You decide what it knows, who may hear it, and which model it runs on. It lives on your own server.

## Quick start

You need a current LTS release of Node.js (22.12 or newer). No database required.

```bash
git clone https://github.com/nevzatcirak/mostlyme.git
cd mostlyme
npm install && npm run build && npm start
```

Open http://localhost:3000/admin and enter the setup code from your terminal. The wizard asks for the rest. Visitors get the assistant at http://localhost:3000, and nothing else.

<details>
<summary><b>Run it with Docker and Postgres</b></summary>

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)" > .env
docker compose up -d --build
docker compose logs app     # shows the setup code
```

On a server, add `PUBLIC_URL=https://your.domain` to `.env` and put an HTTPS proxy in front of port 3000, which is open to that machine only. Every release is also an image for amd64 and arm64, `ghcr.io/nevzatcirak/mostlyme`; on Swarm or Kubernetes hand it its secrets as files with `MOSTLYME_SECRET_FILE`, `PGPASSWORD_FILE` or `DATABASE_URL_FILE`. To keep the dashboard off the internet, see [Only the assistant in public](#only-the-assistant-in-public).
</details>

<details>
<summary><b>Let your coding agent do it</b></summary>

Open the cloned folder in Claude Code, Codex or a similar tool and paste:

```text
Read README.md and AGENTS.md, then get MostlyMe running for me.
Ask whether I want Docker, and which address it should use.
Give me the setup code when it starts. Never ask me to paste an API key into this chat.
```
</details>

## Setup

| | |
|---|---|
| **1. Name it.** Yours is “Mostly” and your first name, unless you have a better idea. | **2. Sign in with GitHub or Google.** The first account in owns the instance. |
| <img src="docs/images/setup-name.png" alt="Setup step asking for the assistant's name, language and tone"> | <img src="docs/images/setup-signin.png" alt="Setup step offering GitHub or Google sign-in"> |
| **3. Connect models.** A main model, plus an optional small model and backup. | **4. Choose repositories.** Each one stays hidden until you say who may see it. |
| <img src="docs/images/setup-models.png" alt="Models step with a tested Anthropic connection"> | <img src="docs/images/dashboard-repos.png" alt="Dashboard listing repositories with a visibility for each"> |

Everything can be changed later in the dashboard.

## Teach it about yourself

<img src="docs/images/knowledge.png" alt="Dashboard listing facts found in a CV and repositories, grouped, with some selected for approval" width="820">

1. **Add sources.** A CV or LinkedIn PDF, your own notes, your Medium articles, and the repositories you have made visible.
2. **Review the facts.** They come in groups, and each one shows the quote it came from. Quotes and names that are not in the source are thrown away before you see them. Whether the quote really supports the fact is for you to judge. The **Map** shows how everything found connects. There you can also remove an entry or move it to another type. Medium accounts and repositories can be read again by hand or on a schedule.
3. **Choose who sees them.** Everyone, signed-in visitors, invited people or nobody.

Add your **links** as well: LinkedIn, GitHub, X, Medium or your own site, each with its own visibility. Visitors see them on the assistant's page, and it gives them when asked. For a Medium profile, one tick also reads your latest articles: title, date and address come from Medium, and your model adds what each one is about ([ADR 0008](docs/adr/0008-links-and-articles.md)).

**Social media accounts.** A professional Instagram account can be connected with a token of your own. Decide one by one who learns that it exists, who sees its posts and who sees its numbers. With your MCP key you can ask about all of them, private ones included. See [ADR 0011](docs/adr/0011-accounts.md). The account is read every day, and `analyze_account` tells your AI assistant what works, when and for whom, so that it can advise you ([ADR 0012](docs/adr/0012-account-analysis.md)).

Hide a repository later and everything that rests only on it disappears with it. A fact that another source also backs stays, so hide the fact itself to withdraw it.

## Let people ask

<img src="docs/images/chat.png" alt="A visitor asks what she is known for and gets a plain answer" width="820">

Turn on the assistant page under **Sharing**. The assistant answers only from facts that the visitor may see:

- **Everyone** sees what you made public.
- **Signed-in visitors** also see what you share with people who show who they are, through GitHub or Google.
- **Invited people** open a link you create for them. You can withdraw it at any time.

Visitors can give the address of a job ad. The assistant reads the page when the site allows that and compares it with what it knows. For sites that keep assistants out, such as LinkedIn, it shows a box to paste the text into.

Google sign-in can be added at any time under **Sharing**.

Only you can open the dashboard. Everyone else gets the assistant, also after signing in. Visitors are offered a sign-in when it would show them more, and you can require one before the first question.

Visitors get a plain answer and the public links that belong to it. What each claim rests on is for you: open the conversation in the dashboard and every claim carries a numbered note. The model picks the notes, and code removes any that point to a fact it was not given. For GitHub sign-in by visitors, tick "Let other people's accounts use this app" when you create the GitHub App.

## See how well it answers

Open a conversation and choose **How this answer came about** under an answer: which model wrote it, what it looked up, how long it took and what it cost. Nothing that was said is kept there.

Before you change a model, ask it sixty questions with known answers, about two people who do not exist:

```bash
docker compose run --rm -T --no-deps app node dist/server/eval/main.js > answers.md
```

It runs beside the assistant, in a container of its own, and needs about 900 MB of memory. It uses your models and costs up to three million tokens with your provider, apart from the assistant's daily limit. `--times 1` is a cheaper first look, `--group privacy` asks only one kind. When a single answer tells something private, the round does not pass ([ADR 0019](docs/adr/0019-questions-with-known-answers.md)).

## Only the assistant in public

The dashboard can live on its own port, so the public address has no sign-in page and no administration at all:

```bash
ADMIN_URL=http://localhost:3001
```

Publish port 3000 and keep 3001 to yourself, for example through an SSH tunnel: `ssh -L 3001:localhost:3001 your.server`. Docker Compose already binds it to the server itself only. Set this before you create the GitHub App, or add `<ADMIN_URL>/api/auth/github/callback` to its callback addresses.

## Move to another server

Stop the old one first, and run the same version on both sides:

```bash
npm run -s data export mostlyme.gz                                        # where it runs now
docker compose exec -T app node dist/server/move.js import - < mostlyme.gz # on the new one
docker compose restart app
```

The new one needs the old `MOSTLYME_SECRET` (without one in your settings, it is in `data/secret.key`) and must not have an owner yet. Everything comes along except sign-ins. Add the new address to the callback addresses of your GitHub App and change its setup address. The file holds personal data in readable form: delete it afterwards.

## Let people reach you

When a visitor wants to meet you or leave a message, your assistant shows a short form for their name, email address and subject, filled in with what they already said. The request waits for you under **Inbox** and reaches you by email or Telegram. Accept it, pick a time, and the visitor gets a mail with a calendar entry. Or mark it as done, or delete it: neither sends a mail. Nothing is agreed without you.

## Let AI assistants ask about you

Turn on open access under **Sharing**, then anyone can connect:

```bash
claude mcp add --transport http mostlyme https://your.domain/mcp
```

It is read-only, shows only what everyone may see, and runs no model, so it costs you nothing. Every answer says whether a claim has a public source, a private one, or is your own word.

For your own tools, create a key on the same page. With it they see everything you approved, your requests and conversations, and can record your answer to a request:

```bash
claude mcp add --transport http mostlyme-owner https://your.domain/mcp --header "Authorization: Bearer mme_…"
```

Keep a key like a password. You can remove it at any time.

## What works today

- **Any model.** Anthropic, OpenAI, Gemini, OpenRouter, Ollama or any OpenAI-compatible server. Keys are encrypted and never shown again.
- **Your account, your instance.** GitHub or Google sign-in, tied to your permanent account id.
- **Repository permissions.** Read-only access to the repositories you pick, with a visibility for each: hidden, everyone, signed-in visitors or invited only.
- **Knowledge with evidence.** Facts from your documents and repositories, approved by you.
- **Links and Medium articles.** Where else to find you, and what you wrote there.
- **Chat with evidence.** Streamed answers, checked against your facts, a small model for simple questions, and a backup when the main one fails.
- **Conversations you can read.** Every conversation with a short summary, who it was with, and a retention period you choose (90 days by default, or forever). You can delete any of them.
- **Limits in force.** Messages per visitor, tokens per day and model calls per answer.
- **Today.** One page with what people asked about, questions the assistant could not answer, opportunities and anything odd. Answer an open question once and the next visitor gets the answer ([ADR 0017](docs/adr/0017-today.md)).
- **Connect ChatGPT or Claude.** Add `https://your-address/mcp/owner` there, choose OAuth, sign in to your dashboard and agree. Tools that can send a header can use a key ([ADR 0016](docs/adr/0016-connecting-apps.md)).
- **Public MCP server.** Eight read-only tools for any MCP client, old or new.
- **Chats like a mailbox.** Search what visitors asked, star it, mark it as read, and delete many at once.
- **Meeting requests.** Collected by the assistant, decided by you, answered by email with a calendar entry ([ADR 0007](docs/adr/0007-requests-and-owner-access.md)).
- **Answer from Telegram.** Reply to the notification in your own words. The assistant writes it out and shows it to you; it goes out when you press Send.
- **Notifications.** An email (your own SMTP server, TLS required) or a Telegram message when somebody starts a conversation, at once or as one daily digest. Off until you set it up; details are in [ADR 0005](docs/adr/0005-notifications.md).
- **Activity log.** Who signed in and what changed.
- **English and Turkish.** [Adding a language](CONTRIBUTING.md#add-a-language) is one file.

## Roadmap

- [x] **Foundation:** setup wizard, sign-in, models, limits, repository permissions
- [x] **Knowledge:** import from CV, LinkedIn, GitHub and Medium into an evidence-backed graph you approve, and a public MCP server
- [x] **Chat:** answers with evidence, tiered access, invitations, limits in force
- [x] **Generative UI:** answers can carry a timeline, project cards, a comparison, grouped skills, a job description next to what is known and follow-up buttons, each claim with its evidence ([ADR 0004](docs/adr/0004-generative-ui.md))
- [x] **Assistant:** conversation summaries in the dashboard, email and Telegram notifications
- [ ] **Agent to agent:** other people's agents can talk to yours, and sensitive questions wait for your approval
- [ ] **Reach:** an embeddable widget, a showcase of agents built with MostlyMe

The reasoning behind these choices is in the [decision records](docs/adr).

## Settings

| Variable | Default | |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:3000` | The exact address people use. Sign-in depends on it. |
| `PORT` | `3000` | |
| `ADMIN_URL` | same as `PUBLIC_URL` | Gives the dashboard its own address and port. The public one then serves only the assistant. |
| `ADMIN_PORT` | `3001` | The dashboard's port, used when `ADMIN_URL` is set. |
| `DATABASE_URL` | built-in database | A Postgres address. |
| `MOSTLYME_SECRET` | created in `DATA_DIR` | Encrypts stored keys. Back it up. `OPENWHOAMI_SECRET`, its old name, still works. |
| `DATA_DIR` | `./data` | Built-in database and generated secret. |
| `TRUSTED_PROXIES` | `0` | How many reverse proxies stand in front. Needed to limit visitors and MCP callers one by one. Set it only when this server can be reached through the proxy alone, because callers can forge the address otherwise. |

## Support the project

If MostlyMe is useful to you, a ⭐ helps others find it. [Contributions](CONTRIBUTING.md) and translations are welcome.

## Credits

Made by [Nevzat Çırak](https://github.com/nevzatcirak). The setup experience was inspired by [AI Portfolio Builder](https://github.com/mutlumehmet/ai-portfolio-builder). The interface shares its theme with [CIRAK](https://github.com/nevzatcirak/cirak) and uses the [Schibsted Grotesk](src/web/public/fonts/OFL.txt) typeface under the OFL. Licensed under [Apache-2.0](LICENSE).
