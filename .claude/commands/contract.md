---
description: Add or change an API endpoint in the contract before any code
argument-hint: <METHOD /path and a one-line purpose>
---
Change: $ARGUMENTS

1. Read `contracts/API.md` (conventions at the top) and the related tables in `docs/DATA-MODEL.md`.
2. Add or modify the endpoint entry using the same template as the others: method, path, roles, query/body schema, response 200 shape, error codes.
3. Add or update a realistic example in `contracts/examples/<resource>.<action>.json` (Indian names, ₹ amounts as strings, ISO dates, no real phone numbers).
4. Record breaking changes in the "Changelog" at the bottom of API.md.
5. Show the diff. Only after the user agrees: implement the backend, then the frontend.
