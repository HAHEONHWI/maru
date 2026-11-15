# Security Policy

## Supported versions

Maru is pre-release. Only the latest `main` is supported.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting ("Report a vulnerability" on the Security tab), or contact @chaeyn directly. Expect an acknowledgement within 7 days.

## Scope notes

Maru connects to a self-hosted home server and an OpenClaw Gateway that can run tools. Treat anything that exposes the Gateway, the remote terminal, credentials, or the approval/audit path as high severity. Vulnerabilities in OpenClaw itself should be reported upstream to the OpenClaw project.

## Personal data

Personal data in the repository is treated as a security issue. Never commit real names, email addresses, phone numbers, addresses, account IDs, tokens or keys, IPs or hostnames of anyone's machines, chat or assistant exports, memory/profile files, or screenshots of real apps. If you find any, report it privately as above instead of opening a public issue.

Before the repository is made public, the full git history is scanned for secrets and personal data (`gitleaks` plus a manual grep for emails, IPs, hostnames, names and home paths). See `docs/PRODUCT.md` §11.
