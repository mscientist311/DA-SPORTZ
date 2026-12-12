# Workspace Guide

- [x] Requirements clarified: React/Vite, Express, SQLite, WhatsApp mock and provider adapters.
- [x] Project scaffolded in the current workspace root.
- [x] Customer booking flow and token-protected admin panel implemented.
- [x] SQLite transaction and concurrency tests added.
- [x] Required dependencies installed; no extension recommendations are required.
- [x] Production build and database initialization checked.
- [x] Local run and configuration instructions documented in README.md.

## Project Notes

- Keep slot ownership and booking status changes inside `BEGIN IMMEDIATE` transactions.
- Do not expose WhatsApp provider credentials to frontend code.
- Preserve the database-level unique constraint on `(date, hour)`.
- Use mock WhatsApp mode for local development and keep `.env` out of version control.
