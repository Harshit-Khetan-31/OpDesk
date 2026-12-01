# Lessons

One line per bug we fixed, so it never happens twice: `- <symptom> → <cause> → <rule>`

- (seed) create-next-app refuses a non-empty folder → frontend/ already has CLAUDE.md and tokens.css → scaffold into a temp folder and move the files (T0.4).
- (seed) `pg` returns numeric and bigint as strings → by design → keep money/ids as strings end to end; never `parseFloat` money.
- Migration checksums differ between Windows and Linux checkouts → git autocrlf turns LF into CRLF on Windows → hash the file with \r\n normalised to \n (checksumOf in migrate-lib.ts).
