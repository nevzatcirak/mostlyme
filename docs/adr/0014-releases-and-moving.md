# ADR 0014: Releases, and moving an instance

- Status: accepted
- Date: 2027-01-01

## Releases

Pushing a tag `v*` is a release, as in the owner's other projects. The tag has to match `package.json` and be on `main`; then the tests run, the image for amd64 and arm64 goes to GHCR (and to Docker Hub when the repository has the secrets for it), and the GitHub release opens last. The image holds JavaScript only, so it is built once for both platforms; the build fails if a native module slips in.

## Secrets from files

Swarm and Kubernetes hand out secrets as files. `MOSTLYME_SECRET_FILE`, `PGPASSWORD_FILE` and `DATABASE_URL_FILE` are read at the start. Setting both forms is an error, so that nobody wonders which one counts.

## Moving

- One file holds every table, written and read by the database itself as JSON, so numbers and times keep their precision. It works between the built-in database and Postgres in both directions.
- Saved keys stay encrypted in it. The export carries a fingerprint of the secret, derived one way, and the import refuses another secret instead of leaving unreadable keys behind.
- Importing needs the same version on both sides and an instance without an owner. It never merges or overwrites somebody's data.
- Sessions do not move: they belong to the old address.

This is for moving. Regular backups of Postgres are better made with `pg_dump`.
