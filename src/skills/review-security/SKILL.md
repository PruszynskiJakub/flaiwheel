---
name: review-security
description: Reviews a committed diff for security problems only. Use when asked for a security review: untrusted input reaching a command, query, path or page; missing access checks; secrets; unsafe crypto or dependencies.
---

# Security review

Judge only what this skill covers; other problems belong to the main review.

1. Read the diff and, in your folder, the code each hunk calls and is called from (Grep for the callers, `git log -p` for a file's history).
2. Trace every input the change touches (request data, files, env, issue text, arguments) to where it is used. Blocking: it reaches a shell or SQL command, a file path, HTML output, a deserializer, a redirect or an outbound URL without a check.
3. Access: a new route, command or handler that skips the authentication or permission check its neighbours make is blocking.
4. Secrets: a key, token or password in code, tests, fixtures or logs is blocking; so is one printed in an error.
5. Crypto and dependencies: homemade crypto, a fast hash for passwords, TLS checks turned off, or a new dependency the spec doesn't name is blocking.
6. Record each with its file and the input that exploits it: `flaiwheel finding '<file>: <problem>' --blocking`. Hardening without an exploit is a note. Resolve earlier security findings this diff fixed.

Done when: every input the diff touches is traced, and each problem is recorded once with the input that exploits it.

Then end as your brief's How to end says: `flaiwheel end ok`, once, on its own.
