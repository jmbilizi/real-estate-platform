# API and contracts

- A caller that is already deployed still works. A removed field, a new required field or a stricter
  check breaks it.
- Compare both sides field by field: name, type, null, enum value, date format. Use
  `.agents/agents/contract-sync-reviewer.md` when the sides use two languages.
- The gateway has the route, and the service runs in each environment that gets the route.
- The OpenAPI document, the shared contract and the handler agree.
- Errors have the right status. A bad input gives 400, not 500 and not an empty 200.
- The caller handles a timeout, an empty list and an error.
