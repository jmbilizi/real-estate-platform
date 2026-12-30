# Web UI

- Business data comes from an API: categories, prices, plans, rules. An API failure shows an error,
  not a built-in copy.
- A test runs the real path. A spec that mocks the helper under question proves nothing.
- Loading, empty, error and long-text states exist, and none of them claims something false. An
  error does not say "no results".
- The page works at 360 px and has no sideways scroll.
- Each control works with a keyboard and has a name. Focus goes to a sensible place after a dialog.
- State resets when the route, the account or the filter changes. A late response does not replace a
  newer one.
- Server and client render the same first HTML. Watch dates, locale and window size.
- User-facing text follows the project documents. Numbers, reviews and offers are real or labelled.
