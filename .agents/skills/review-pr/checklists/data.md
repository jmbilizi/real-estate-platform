# Database

- A migration runs while the old code still serves. A dropped or renamed column breaks that code.
- An index on a large table builds without a write lock, and a failed build can run again.
- The migration number is free on `dev`.
- A new query has an index for its filter and its sort. Judge pages read with a cold cache, not the
  warm time.
- Compare a rewritten query with the old one: nulls, duplicates, ties in the sort, empty input.
- Writes that belong together are in one transaction. A retry does not write twice.
- A list has a limit, and its page order is stable.
