# Security policy

Please report vulnerabilities privately through GitHub's **Report a vulnerability** button (Security tab) on this repository. Do not open a public issue.

Include the affected version or commit, steps to reproduce and the impact. We aim to reply within 7 days.

## Deployment notes

- This edition is single-tenant: everyone who can reach the app sees every project. Set `APP_PASSWORD` and `SESSION_SECRET` before exposing it beyond your own machine or private network, and serve it over HTTPS.
- PDF text is stored in the database. Back up and protect the database like any other private data.
