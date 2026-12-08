# Application sample data — build context

Checkpoint of the synthetic organisation dataset being built under `public/application/`.
Read this before continuing the work so decisions aren't re-litigated or silently reversed.

## Goal

A comprehensive, realistic sample dataset representing a real-world organisation, built up over time.
Company premise: based in Spain, offices worldwide. Target: 15,000–20,000 employees, hired/terminated
over 10+ years, headcount growing from a base of 10 along a realistic irregular path that has been
slowing for roughly the last 4 years.

**Hard requirement:** identifiers and generated attributes (names, birthdates, gender, ethnicity, location)
must stay the same across regenerations unless something specific is deliberately changed. This is why
generation is done with `@snaplet/copycat` (deterministic, keyed by id) rather than plain seeded `faker`.

## Current files (Phase 1 + Phase 2 of the original plan)

| File | Columns | Notes |
|---|---|---|
| `public/application/people.csv` | `personId, firstName, lastName, birthDate, genderId, ethnicBackgroundId, locationId` | 29,714 rows (incl. header); `personId` = `P000001`… |
| `public/application/locations.csv` | `locationId, country, city, sizeTier` | 20 offices, `locationId` = `L01`…`L20`; `L01` = Madrid HQ |
| `public/application/organisations.csv` | `organisationId, name` | `O001`, "Vilanova Global Group, S.A." (fictional employer), then one row per customer, `O002`…`O901` |
| `public/application/hr/workforce/engagements.csv` | `employmentId, personId, employerId, hireDate, terminationDate` | `employmentId` = `EM0000001`…; one row per person (no rehires yet); `terminationDate` empty = still active |
| `public/application/CRM/customers.csv` | `customerId, organisationId, industryId, sizeTier, locationId, startDate` | 900 customers, `customerId` = `C00001`…; the name is in `organisations.csv`; `locationId` is the office that serves them |
| `public/application/CRM/serviceCalls.csv` | `serviceCallId, customerId, productId, personId, severityId, openedDate, resolvedDate, visitCount, satisfactionScore, previousServiceCallId` | 13,662 calls, `serviceCallId` = `SC0000001`…; `personId` is the engineer; an open call has no `resolvedDate` or `visitCount`; `previousServiceCallId` is set when a fault came back |
| `public/application/ERP/products.csv` | `productId, name, productFamilyId, complexityId, unitPrice, launchDate` | 22 products in 6 families, `productId` = `PR001`…; prices in euros |
| `public/application/ERP/orders.csv` | `orderId, customerId, productId, quantity, unitPrice, orderDate` | 10,684 orders, one product each, `orderId` = `OR0000001`… |
| `public/application/HR/Learning/courses.csv` | `courseId, name, productFamilyId, durationHours, validityMonths` | 7 courses, `courseId` = `CR01`…: Service Fundamentals and one certification per product family |
| `public/application/HR/Learning/trainingRecords.csv` | `trainingRecordId, personId, courseId, completionDate, expiryDate, score` | 1,658 records for the 293 service engineers, `trainingRecordId` = `TR0000001`… |

Latest generation run (2026-12-08): 29,713 people ever hired, **17,498 currently active** (within the 15k–20k target).

## Generator

- Script: `scripts/generateGlobalWorkforce.ts`, run directly by Node with no compile step.
- Run with: `npm run generate:globalWorkforce` (runs `node scripts/generateGlobalWorkforce.ts`).
- After regenerating, also run `npm run build` to refresh `public/applicationIndex.json`.
- Re-running with no code changes reproduces byte-identical output (verified).

### How it works

1. Builds a monthly timeline from Jan 2016 to the current month.
2. Target headcount per month = a single logistic curve (`GROWTH_STEEPNESS = 6.5`, `GROWTH_INFLECTION = 0.58`,
   `START_HEADCOUNT = 10` → `FINAL_TARGET = 17,500`) plus a bounded random-walk noise term
   (`NOISE_STEP = 0.03`, `MAX_NOISE = 0.1`) for the "irregular ups and downs."
   - Note: an earlier two-phase (logistic-then-decay) curve was tried and rejected — it produced an
     artificial flat plateau mid-timeline instead of one smooth accelerating-then-decelerating curve.
     Single logistic is the current, working approach.
3. Each month: existing active people roll against a tenure-based attrition hazard
   (`hazardForTenure`, ~13%/year blended, bathtub-shaped: elevated in year 1, lower mid-tenure, retirement
   ramp from age 63+). Then hires or extra layoffs reconcile actual headcount to that month's target.
4. All per-person attributes are derived via `copycat`/`fictional.oneOfWeighted` keyed on `personId` (or
   `locationId`/month index for simulation-flow randomness) — so tuning the curve/attrition parameters
   changes *who gets hired when*, but a given `personId`'s name/birthdate/gender/ethnicity/location stays
   fixed as long as that id still gets generated at all.
5. Names are locale-aware: each location has a weighted set of `@faker-js/faker` locale instances (e.g.
   Madrid mostly `es`, Tokyo mostly `ja`), seeded deterministically per person via `faker.seed(...)`.
6. Ethnic background: 9-category taxonomy (`white`, `black`, `eastAsian`, `southAsian`, `southeastAsian`,
   `hispanicLatino`, `middleEastern`, `indigenous`, `mixed`), each location has its own weighted distribution
   correlated with realistic local demographics (per user decision — not independent of location).

### Locations (20 total, weighted by size)

Madrid (HQ, largest) and Barcelona in Spain; major hubs in London, New York, Mexico City; medium offices in
Paris, Berlin, Milan, Lisbon, Amsterdam, São Paulo, Bogotá, Singapore, Tokyo, Mumbai, Dubai; small satellites
in Dublin, Buenos Aires, Sydney, Johannesburg. Full list with country/city/sizeTier in `locations.csv`.

## Sales and service (added 2026-12-08)

The same script also generates what the company sells and services, in `generateSalesAndService`, after the workforce.
It exists to support the documentation's worked example: does training service engineers pay off? Do trained
engineers fix more service calls on the first visit, and do the customers they help order again? The answer needs all
three areas: HR (people, engagements, training), CRM (customers, service calls) and ERP (products, orders).

- **Reuses the existing data.** A service engineer is one of the generated people (1% of them, by `personId`), active
  only between their hire and termination dates. A customer is an organisation, served by one of the 20 locations.
- **Runs month by month**, in the order things happen: faults in what customers already own, the calls about them, then
  new orders. A customer's `goodwill` rises with good service and falls with poor service, and scales how often it orders.
- **Patterns built in**, all tunable from the constants at the top of the script:
  - A first-visit fix is more likely when the engineer is certified on the product's family, most of all on complex
    products (about 74% against 48%), and with longer tenure. The certification's effect fades after a year.
  - The dispatcher prefers certified engineers, so a plain trained-against-untrained comparison is confounded, as in
    real data. The same engineers before and after their first certification show about 69% against 81%.
  - A call that needs more visits takes longer, scores lower on satisfaction and is more likely to come back.
  - Customers with poor service order less the following year, in every size tier.
- **Repeatable.** Every value is drawn from a hash of its key, so a run on the same day reproduces the files exactly.

## Key decisions already made (don't re-ask)

- New parallel dataset, not a reuse/extension of the old `people.csv`/`organisations.csv` stub data (that
  legacy scaffolding — `personId` `P00001`-style with no names — was moved by the user to top-level
  `public/people.csv` and `public/workforce/`, outside `application/`, and is unrelated/unused now).
- Split person-identity vs employment-event tables (not one flat file) — matches the old
  `HR_Workforce.png` ER diagram (Person / Person Employment).
- Tooling: `@snaplet/copycat` + `@faker-js/faker` (both installed as devDependencies).
- Id schemes: `personId` = `P######` (6-digit), `locationId` = `L##`, `organisationId` = `O###`,
  `employmentId` = `EM#######` (7-digit).
- Naming: "office" → renamed to "location" throughout (files, columns, code) per user request.
  "employments.csv" → renamed to "engagements.csv" and moved to `hr/workforce/` per user request.
  "employeeId"/"employee" → renamed to "personId"/"person" throughout per user request.
  "humanResources" directory → renamed to "hr".

## Open / not yet done (future phases from the original plan)

- Jobs / positions, org hierarchy beyond a single flat employer, compensation, contracts.
- Growth-curve fine-tuning is expected/welcome later — the tunable constants are all at the top of
  `scripts/generateGlobalWorkforce.ts` (`GROWTH_STEEPNESS`, `GROWTH_INFLECTION`, `ANNUAL_ATTRITION_RATE`,
  `NOISE_STEP`, `MAX_NOISE`, `FINAL_TARGET`).

## Environment quirk (unrelated to this dataset, but observed repeatedly)

Something in this environment auto-commits and pushes version-bump commits (`vX.Y.Z`) to `origin/main`
shortly after `npm install`/file changes — not triggered by Claude directly. Don't be surprised by commits
on `main` that weren't explicitly requested in a conversation.
