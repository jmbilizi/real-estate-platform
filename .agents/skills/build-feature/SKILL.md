---
name: build-feature
description:
  'Use before planning, ticketing or building any feature that a user sees and that needs data: a
  new page, a form, a list, a search, a booking. Gives the order of work through the full stack
  (data, API, gateway, page), says where each piece of data must live, and says what proves the
  feature works. Use it also when you review or split such a feature.'
---

# Build a Feature From the Data Up

A page is the last part of a feature, not the first. A page with built-in data looks finished and
proves nothing. It also sets a design that the data must follow later.

Follow the steps in order. Each step names a document. The project documents hold the facts. This
skill holds only the method.

## 1. Read what the product says

- Read the product spec section for this feature, its data model section and the guide of each
  project that you touch. The root guide lists them.
- Write the user path in 3 to 6 plain steps: who does what, and what each person sees next.
- If the spec names a reference product, study how that product works before you design. Use its own
  help pages. Write down its objects, its states and its fields, not its colors.
- **The spec wins.** If you think the spec is wrong, too large or not legal to build, stop and ask
  for a ruling. Do not write a ticket that quietly builds another product.

## 2. Design the data

Name the objects, the fields, the states and the owner service. One service owns each object. Write
this in the design document of the feature before the first ticket.

Then decide where each list and each text lives:

| Question                                                                             | If yes                                               |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Can staff or the business want to change it without a developer?                     | A table in the owner service, read through its API   |
| Do two clients or two services need the same list?                                   | A table in the owner service, read through its API   |
| Does stored data point to it, for example a category of a profile?                   | A table with a foreign key                           |
| Is it a fixed set of states that code depends on, for example `draft`?               | An enum in the contracts library of the owner        |
| Is it only how one client shows a known value: an icon, a color, a label of an enum? | The client, with a safe default for an unknown value |
| Is it page text: a heading, a help line, a legal notice?                             | The client                                           |

Two copies of one list, with a test that compares them, is a sign that the list needs a table.

## 3. Cut slices that work

- A slice is one user path that works from the database to the screen. Start with the smallest one
  that a real person can use.
- When one slice is too large for one pull request, stack the pull requests in this order: data and
  API, then gateway route and page. Each one leaves the system in a working state.
- Build the client when the backend is ready to be used: its API runs in the first shared
  environment. Until then, build the backend of the next slice.
- When a business list can grow, the first slice includes the way to add to it with no release. Seed
  rows only start the list.
- Do not build a row of APIs for pages that nobody planned.

## 4. Build in this order

1. **Data**: the migration, its constraints and its down step. Put the first rows of a reference
   table in a migration.
2. **Contract**: request and response shapes in the contracts library of the owner.
3. **API**: rules and permissions in the service. Tests run on a real database.
4. **Gateway**: the route, its rate limit and its test. The service must run in that environment.
5. **Page**: reads the API. It has a loading, an empty and an error state. When the API fails, the
   page says so. It never shows a built-in copy of the data.
6. **Proof**: see step 5.

## 5. Prove it

Unit tests do not prove a feature. A test that replaces the API or a helper with a made-up answer
can pass while the page is broken.

- Run the page in a browser, at phone width and at desktop width, against the real service with rows
  that a test script made.
- Do the full path as each person: write, save, reload, read as the other person.
- Use difficult values: a name with a space, an empty list, a long word, a failed call.
- If the real service cannot run on this machine, use a stand-in for the check, say so in the pull
  request, and repeat the check in the shared environment after the merge. The feature is not done
  before that.

## 6. Stop signs

Stop and go back to step 2 when you see one of these:

- An array of business objects in client code.
- A comment such as "the API will use the same ids later".
- A page that says that nothing exists yet because no API exists.
- A ticket that takes a part of the spec away and gives no ruling.
- A test that mocks the only part that could be wrong.
