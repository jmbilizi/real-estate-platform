# Connect Community: Design and Order of Work

`PRD.md` sections 4.3 and 8 say what Connect is: a community for consumers, professionals, aspiring
professionals and landlords. This document gives the data model and the order in which we build it.
Method: `.agents/skills/build-feature/SKILL.md`.

## What other communities do

Read on 2026-12-30 from the pages under [Sources](#sources).

| Product                  | Groups                                                                                            | Who starts a group                    | Home page                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------- |
| Airbnb Community Center  | A public forum with six topics. Members-only forums by type of host. Local clubs by city          | Airbnb leads forums. Hosts lead clubs | One list: public posts and posts of my groups, with a filter by group |
| BiggerPockets            | Subject forums. The place is a tag on a thread, and a person can follow places                    | Not stated                            | Newest, Trending, Unanswered                                          |
| Nextdoor Groups (2020)   | A subject with a boundary: a neighborhood, the ones near it, or the city. Messages, polls, events | A member, not a business page         | The neighborhood feed                                                 |
| Nextdoor redesign (2025) | Not stated                                                                                        | Not stated                            | Neighbor posts, alerts, news from publishers, recommendations         |

## What we take, and what we change

- **Take:** Airbnb's shape. Local groups and subject groups are one thing in the data, and one home
  feed shows both. Our local group is a city or a neighborhood.
- **Change:** a local group is useful before the first post. It shows new listings, price cuts and
  open houses from our licensed listing data. None of the pages under Sources describes this.
- **Change:** a place comes only from listing data. Members cannot name or describe a place. This
  stops steering in a group name.
- **Add:** a post can lead to a service or a home (PRD 4.6 and 5.7).

## Data model

Owner: `social-service`, schema `connect`. Every client reads these through the API.

| Table                  | Holds                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `members`              | Account and public name                                                                                                |
| `groups`               | Key, kind (`city`, `neighborhood`, `professional`, `topic`), name, summary, order, open or closed                      |
| `memberships`          | Account and group                                                                                                      |
| `topics`               | Slug, name, order, open or closed, and the group kinds that use it                                                     |
| `posts`                | Group, topic, author, title, text, review state                                                                        |
| `replies`              | Post, author, text, review state                                                                                       |
| `reactions`            | Post or reply, account, kind. One for each account                                                                     |
| `reports`              | Content, reporter, reason                                                                                              |
| `moderation_decisions` | Staff decision with its reason. Append-only                                                                            |
| `post_media`           | Post, media id, alt text, order                                                                                        |
| `events`               | Group, title, start and end, place text or link, author. An open house stays in `property-service` and only shows here |
| `event_responses`      | Event, account, going or not                                                                                           |

A city or neighborhood row uses the place key of the listing data. It starts at the first join.
Staff add the professional and topic rows. `groups` replaces the `places` table of #1197. A managed
community (community, property, unit) is a later kind of group with its own access rule.

**A new group or topic needs no code (stakeholder ruling, 2026-12-30).** Staff add it on a staff
page. The migration gives only the first rows: the groups that PRD 8 names (Aspiring Agents DMV,
Contractor Network) plus First-Time Buyers and Landlords, and the topics Home upkeep, Moving in,
Local notices, Buying and renting questions, and Recommendations. A group or topic in use closes. It
is never deleted, because posts point to it.

**Code, not data:** report reasons, because housing discrimination has its own rule. The Fair
Housing phrase list, because each change needs a review. Text limits. Page headings and notices.

**Access.** Any role can join any group (PRD 4.3). An account with more than one role has the rights
of all its roles (PRD 8). Assistants follow the same rule in slice 11.

**Gated preview.** A visitor who is not signed in sees the name of a group, its post count and its
home activity. In place of the posts, the page shows a blurred area with no post text in it and a
sign-up action. The waitlist button stays while posting is closed. It goes away when posting opens.

## Order of work

Each slice works from the database to the screen, on dev, before the next one starts. The API of a
slice runs on dev before its page is built (stakeholder ruling, 2026-12-30). The place pages with
listing data (#1186, #1188, #1190, #1192) read an API that runs today, so they can ship first.

| #   | Slice                | A person can                                                                                                                                                                                                                                                                                    | Needs            |
| --- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 0   | Service runs on dev  | Nothing yet. App, wiring, caller identity (#1177, #1182, #1184), then switch on (#1147)                                                                                                                                                                                                         | #1163            |
| 1   | Groups               | See the groups, join a city, a neighborhood or a professional or topic group. Staff add and close groups and topics                                                                                                                                                                             | 0                |
| 2   | Posts with safety    | Post with a topic, reply, report. Staff decide in a queue. Posting opens on dev when all of this works                                                                                                                                                                                          | 1                |
| 3   | Home feed            | Open Connect and see new posts of the joined groups beside new listings, price cuts and open houses of those places                                                                                                                                                                             | 2                |
| 4   | Reactions and trends | Mark a post as helpful. See which topics have the most activity this week, and facts from active listings for a place                                                                                                                                                                           | 3                |
| 5   | Updates              | Get a message in the app for a reply, a mention, a decision or a new post in a group. An open page shows new posts with no reload                                                                                                                                                               | 2                |
| 6   | Photos               | Add photos to a post                                                                                                                                                                                                                                                                            | 2, file storage  |
| 7   | Events               | See the open houses of a place as events. Staff add an event to a group, and a member says if they go                                                                                                                                                                                           | 3                |
| 8   | Verified Resident    | Show a badge for a neighborhood after an approved claim. No address shows                                                                                                                                                                                                                       | 2, claims        |
| 9   | Search               | Find people, topics and groups                                                                                                                                                                                                                                                                  | 3                |
| 10  | Links to Services    | Open a service from a post. Turn a "Looking for a contractor" post into a quote request, and a mentorship post into a request. A reply can name a listed provider, with a label. A new verified provider gets a suggestion of groups to join. A consumer can choose to share a finished project | Services 5, 6, 8 |
| 11  | Managed communities  | Landlords and residents use a private group                                                                                                                                                                                                                                                     | 2, claims        |
| 12  | Links to Homes       | See on a listing or search page how many people discuss its neighborhood. The page shows a count and a link, never a quote                                                                                                                                                                      | 3                |

**Later, not in a slice:**

- Trends from sold homes. The Bright MLS rules for sold data come first (PRD 4.6).
- "Top-rated this month". It needs real reviews from Services slice 7.
- Early access to a `Coming Soon` listing in a group. PRD 4.6 marks it as an idea that needs legal
  sign-off, not a committed feature.

**Before posting opens on prod:** pause an account, ask for a second look, block a member, account
deletion (#1158 to #1161), and a named person who watches the queue.

## What happens to the work that exists

| Work                                                | Decision                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| #1177, #1182, #1184: app, wiring, caller identity   | Keep. They hold no product design                                                          |
| #1186, #1188, #1190, #1192: place pages and search  | Keep. They show listing data from a running API                                            |
| #1197: join a place                                 | Change `places` into `groups` with four kinds. Add the `topics` table. Keep the join rules |
| #1198: posts and feed                               | A post points to a group and a topic row. Keep the rest                                    |
| #1200, #1203, #1205, #1208: replies, reports, staff | Keep. They take the group key from the change above                                        |

No table of this stack is live, so the change goes into the first migrations.

## Open decision for the stakeholder

**Can a member start a group?** Proposal: no at launch. Staff add groups, and a member can suggest
one. Airbnb leads its subject forums, and hosts lead the local clubs. Nextdoor lets members start
groups. A free name brings a Fair Housing risk and needs more staff review.

## Sources

- [Airbnb: the new Community Center](https://www.airbnb.com/resources/hosting-homes/a/introducing-the-all-new-community-center-773)
- [Airbnb: Host Clubs](https://www.airbnb.com/help/article/4060)
- [BiggerPockets forums](https://www.biggerpockets.com/forums)
- [Nextdoor Groups](https://business.nextdoor.com/local/resources/how-local-businesses-can-use-nextdoor-groups-to-connect-with-the-community)
- [Nextdoor redesign, 2025](https://about.nextdoor.com/press-releases/meet-the-new-nextdoor)
