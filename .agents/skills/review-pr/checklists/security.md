# Security and personal data

- Who can call this? Try it with no session, another account's id, and a lower role.
- The server takes the account id from the session, not from the body or the query.
- A new endpoint has a rate limit when it writes, sends a message or tests a credential.
- Input that reaches SQL, HTML, a shell, a URL or a file path is bound, escaped or checked.
- Logs, errors, URLs, analytics and shared caches hold no token, email, phone or address.
- A per-account response is not in a shared cache, and it goes away after a sign-out.
- A secret comes from the environment. The repo and the client bundle do not hold it.
- The error for "not yours" does not tell more than the error for "not found".
- Personal data has a delete path, and the erasure flow reaches it.
