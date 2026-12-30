# Contributing

```bash
npm install
npm run dev        # http://localhost:5173
npm test
npm run typecheck
```

`npm run dev` starts the API on port 3000 and the web app on port 5173. The setup code appears in the terminal. To start over, delete `data/`. If you set `DATABASE_URL`, empty that database too: `data/` also holds the key that opens its stored secrets.

## Add a language

1. Copy `src/web/locales/en.json` to your language code, for example `de.json`, and translate the values. Keep `{placeholders}` as they are.
2. Add the code to `LOCALES` in `src/shared/schema.ts` and to `messages` in `src/web/i18n.tsx`.
3. Run `npm test`. It fails if a message or placeholder is missing.

## Pull requests

- One topic per pull request, with a test for behaviour that could break.
- Code, comments and docs are in English.
- Database changes: append a new entry to `src/server/migrations.ts`. Never edit an old one.
- Decisions that are hard to reverse get a short record in `docs/adr/`.
