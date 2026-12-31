# Security

Please report vulnerabilities privately through [GitHub security advisories](https://github.com/nevzatcirak/mostlyme/security/advisories/new), not in a public issue.

If you run an instance: keep the dashboard off the internet with `ADMIN_URL` when you can, serve it over HTTPS, set `PUBLIC_URL` to the exact address people use, and back up `MOSTLYME_SECRET` (`OPENWHOAMI_SECRET` on installations from before the rename) or `data/secret.key` separately from the database. Without it, nobody can sign in after the current session ends.
