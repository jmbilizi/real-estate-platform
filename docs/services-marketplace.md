# Services Marketplace: Design and Order of Work

`PRD.md` section 5 says what Services is: a marketplace modeled on Airbnb Services, adapted to real
estate. This document gives the data model and the order in which we build it. Method:
`.agents/skills/build-feature/SKILL.md`.

## What Airbnb Services does

Read on 2026-12-30 from the Airbnb pages under [Sources](#sources).

| Part            | How it works                                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog         | A small list of categories. It opened with ten                                                                                                                 |
| Host            | A profile with a photo, experience and qualifications                                                                                                          |
| Listing         | One service page of a host: title, description, expertise, photos (5 or more), location                                                                        |
| Offering        | What the guest books inside a listing: name, description, photo, price. A listing has 1 or more. Airbnb recommends an entry, a standard and a premium offering |
| Price           | Per guest or fixed. A minimum per booking is possible. Search shows the lowest price                                                                           |
| Place           | The guest's home, the host's place or a public place                                                                                                           |
| Booking         | The guest books at once from a calendar with hours                                                                                                             |
| Review by staff | Identity, experience, reputation, portfolio, licence and insurance. A large change after publication starts a new review                                       |
| After           | Messages in the app, then a review with an overall rating                                                                                                      |

## What we take, and what we change

- **Take:** catalog, provider, listing, offering, calendar, staff approval, reviews tied to a done
  job.
- **Change:** four ways to work, not one. A cleaning has a price and a time. A renovation needs a
  quote. A lender or an attorney needs a consultation. PRD 5.1 gives the model of each category.
- **Add, because we have the homes:** a request starts from a saved home or a listing. The provider
  gets the size, the rooms and the year built from our data. The consumer sends the facts once.

## Data model

Owner: `services-service`, schema `services`. Every client reads these through the API.

| Table                          | Holds                                                                                                                                                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service_categories`           | Slug, name, summary, icon name, order, parent, engagement model, licence rule, open or closed for providers and for consumers. The first rows are the 13 categories of PRD 5.1. The work types of "Home Maintenance & Repair" are children of its row |
| `service_category_questions`   | The questions that a request asks for one category: label, type, choices, order                                                                                                                                                                       |
| `service_providers`            | Account, business name, photo, about text, years in business, languages, service areas, application status, staff reason                                                                                                                              |
| `service_provider_credentials` | Provider, category, licence type, number, state, insurance, expiry date, the staff check and its date                                                                                                                                                 |
| `service_listings`             | Provider, category, title, description, expertise, place mode (client's home, provider's place, remote), status. The approved version and the version in review are apart                                                                             |
| `service_offerings`            | Listing, name, description, what is included, duration, price type (fixed, per hour, from, quote, free), amount in cents, order                                                                                                                       |
| `service_listing_media`        | Listing or offering, media id, alt text, order                                                                                                                                                                                                        |
| `service_availability`         | Weekly hours and days off of one provider                                                                                                                                                                                                             |
| `service_requests`             | Consumer, provider, listing, offering, engagement model, home id, answers, status, start and end time. A database constraint stops two confirmed bookings at one time                                                                                 |
| `service_quotes`               | Request, amount, scope, end date, status                                                                                                                                                                                                              |
| `service_reviews`              | Request, rating, text. One for each done request and side                                                                                                                                                                                             |

This splits `service_listings` of PRD 5.8 in two, as Airbnb does: the listing is the page, the
offering is what a person books.

**A new category needs no code (stakeholder ruling, 2026-12-30).** Staff add it on a staff page. The
migration gives only the first rows. A category in use closes. It is never deleted, because
providers and requests point to it.

**Not data:** page headings, help lines and legal notices stay in the web app. The icon name comes
from the API. The web app draws it, and has a default for a name that it does not know.

**All 13 categories open at launch (PRD 5.1).** "Closed" is a control for staff, not a rollout plan.
Until slice 4 gives the catalog its first services, a category page says that no service is listed
yet. Settlement services (lenders, attorneys, insurance, inspectors, appraisers) carry the referral
disclosure of PRD 6 on their pages and on each request. No category waits for a broker or legal
sign-off (stakeholder ruling, 2026-10-08).

## Order of work

Each slice works from the database to the screen, on dev, before the next one starts. The consumer
sees a tab that grows, never a page with built-in data. The API of a slice runs on dev before its
page is built (stakeholder ruling, 2026-12-30).

| #   | Slice                    | A person can                                                                                                                                                    | Needs               |
| --- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 0   | Service runs on dev      | Nothing yet. App, wiring, caller identity (#1179, #1181, #1183), then switch on (#1122)                                                                         | #1163               |
| 1   | Catalog                  | See the categories on the Services page and in the search bar, from the API. Staff add, edit, order, open and close a category on a staff page, with no release | 0                   |
| 2   | Provider applies         | Make a provider profile with credentials. Staff approve it or ask for changes                                                                                   | 1                   |
| 3   | Photos                   | Add a photo to a profile. `media-service` gives the upload link and checks the file                                                                             | 0, file storage     |
| 4   | Listing and offerings    | Publish a service with offerings and prices, after staff approval                                                                                               | 2. Photos join at 3 |
| 5   | Find                     | Search by service and place. Read a card with the lowest price, then the full service page                                                                      | 4                   |
| 6   | Book by request          | Pick an offering, a home and a time. The provider accepts or declines. Both see the state                                                                       | 5                   |
| 7   | Talk, finish and review  | Message on a request, mark it done, leave a review                                                                                                              | 6                   |
| 8   | Quotes and consultations | Ask for a quote or a consultation                                                                                                                               | 6                   |
| 9   | Start from a home        | Open a service from a listing, a saved home or a Connect post                                                                                                   | 6                   |
| 10  | Pay                      | Pay or leave a deposit in the app                                                                                                                               | 6, payment provider |

Instant booking follows slice 6, when providers keep their calendars true.

## What happens to the work that exists

| Work                                                           | Decision                                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| #1179, #1181, #1183: app, wiring, caller identity              | Keep. They hold no product design                                                             |
| #1176: category list in the web app                            | Replace with slice 1                                                                          |
| #1189, #1191, #1199, #1201: profile, staff review, their pages | Rework into slices 2 and 4. The states, the review rules and the page parts stay useful       |
| #1194, #1202, #1207: public list and pages                     | Rework into slice 5. They list people today. They must list services with prices              |
| #1178, #1180, #1185: brief for a job, home facts, home picker  | Take the home facts and the home picker into slice 6. The questions become table rows         |
| #1204, #1209: send a brief                                     | Rework into slice 6. The one-open-request rule, the limits and the consent record stay useful |

## Open decisions for the stakeholder

1. **File storage.** Photos need an object storage account. PRD 9 names AWS S3.
2. **Payment provider.** Needed at slice 10 only.

## Settled decisions

- **List order (#1080).** Without reviews there is no honest ranking. The list has a daily order
  that nobody can buy, until enough services have reviews. A paid place always shows "Sponsored"
  (PRD 5.10).

## Sources

- [Services and Experiences standards](https://www.airbnb.com/help/article/1451)
- [What is required to host a service](https://www.airbnb.com/resources/hosting-services/a/whats-required-to-host-airbnb-services-744)
- [How to create offerings](https://www.airbnb.com/resources/hosting-services/a/how-to-create-offerings-that-stand-out-717)
- [How to set prices](https://www.airbnb.com/resources/hosting-services/a/how-to-set-your-prices-on-airbnb-718)
- [Introducing Airbnb Services](https://www.airbnb.co.in/resources/hosting-homes/a/introducing-airbnb-services-741)
- [2025 Summer Release](https://news.airbnb.com/airbnb-2025-summer-release/)
- [Licence and insurance checks](https://www.airbnb.com/help/article/3892)
- [How Airbnb reviews hosts](https://www.airbnb.com/help/article/3901)
- [Break features into full-stack slices](https://thoughtbot.com/blog/break-apart-your-features-into-full-stack-slices)
