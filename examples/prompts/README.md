# Copy-paste prompt examples

66 prompts with data, a question and the expected answer, in JSON, TOON,
AK-DATA and AK-DATA COMPACT. Paste one into ChatGPT, Gemini, Claude or any chat
model and compare the answers and the token counts. Every AK-DATA prompt contains
the format definition, so no setup is needed.

48 examples carry **metadata** — the same facts as `$attributes`/`#tags` and as
`/* comments */` (for JSON and TOON: notes before the data). Each prompt can be
built with attributes, with comments, with both or without:
`ak-data prompt --example 11 --attributes --comments`. In
25 of them the question can only be answered with the metadata (*needs
metadata*): what a code means, a unit, which records are tests.

Each folder has the prompt in every format (`json.txt`, `toon.txt`, `ak-data.txt`,
`ak-data-compact.txt`; with attributes and comments: `*.meta.txt`), the expected
answer and `prompts.json` with every combination. Regenerate with `make examples`.

Prompt tokens (o200k_base (approx.), format definition included):

| # | example | tags | JSON | TOON | AK-DATA | AK-DATA COMPACT | AK-DATA COMPACT + metadata |
|---|---|---|---:|---:|---:|---:|---:|
| 1 | [HR table: average salary by department](01-employees-salaries/) | metadata | 2,320 | 1,159 | 1,548 | 1,276 | 1,329 |
| 2 | [E-commerce: revenue per country (nested orders)](02-orders-revenue/) |  | 2,788 | 1,530 | 1,642 | 1,281 | – |
| 3 | [Ops: which service is failing? (logs)](03-logs-incidents/) | metadata | 3,594 | 1,825 | 2,180 | 1,879 | 1,914 |
| 4 | [Agent tool result: pick the best search hits](04-search-tool-result/) | metadata | 1,497 | 1,089 | 1,432 | 1,208 | 1,231 |
| 5 | [Analytics: best days in a time series](05-analytics-top-days/) | metadata | 1,372 | 756 | 937 | 873 | 892 |
| 6 | [Developer data: filter repositories](06-repositories-filter/) |  | 2,175 | 1,517 | 1,312 | 1,079 | – |
| 7 | [Support: unassigned urgent tickets](07-support-triage/) |  | 1,765 | 828 | 1,173 | 960 | – |
| 8 | [Inventory: what to reorder and how much](08-inventory-reorder/) | metadata | 1,597 | 691 | 934 | 834 | 857 |
| 9 | [Scheduling: find a common free hour](09-calendar-free-slots/) | metadata | 1,304 | 608 | 882 | 744 | 764 |
| 10 | [Extraction: emails to structured orders (output format)](10-email-extraction/) |  | 364 | 375 | 514 | 484 | – |
| 11 | [Invoices: overdue and unpaid](11-invoices-overdue/) | metadata, needs metadata | 737 | 469 | 627 | 577 | 675 |
| 12 | [Departures: delayed flights](12-flights-delays/) | metadata | 597 | 339 | 503 | 445 | 496 |
| 13 | [School grades: average per class](13-grades-classes/) | metadata | 574 | 320 | 464 | 428 | 491 |
| 14 | [Crypto prices: top movers](14-crypto-movers/) | metadata, needs metadata | 328 | 252 | 378 | 356 | 413 |
| 15 | [Weather: Fahrenheit forecast](15-forecast-fahrenheit/) | metadata, needs metadata | 272 | 226 | 340 | 332 | 388 |
| 16 | [Bank account: spending per category](16-bank-spending/) | metadata, needs metadata | 612 | 382 | 550 | 486 | 542 |
| 17 | [Servers: CPU above 80 %](17-servers-cpu/) | metadata, needs metadata | 503 | 303 | 445 | 409 | 464 |
| 18 | [Web vitals: slow pages](18-web-vitals/) | metadata | 372 | 273 | 386 | 381 | 446 |
| 19 | [CRM: leads in the proposal stage](19-crm-leads/) | metadata, needs metadata | 654 | 345 | 513 | 468 | 521 |
| 20 | [Shipments: weight per carrier](20-shipments-weight/) | metadata, needs metadata | 481 | 301 | 447 | 405 | 416 |
| 21 | [Recipes: nut-free and quick](21-recipes-nut-free/) | metadata | 356 | 313 | 395 | 361 | 377 |
| 22 | [Films: best-rated drama](22-movies-best-drama/) | metadata | 595 | 471 | 511 | 469 | 489 |
| 23 | [Git log: most active authors](23-git-commits/) | metadata | 795 | 448 | 609 | 555 | 577 |
| 24 | [Hotel: revenue per room type](24-hotel-revenue/) | metadata | 487 | 287 | 429 | 393 | 410 |
| 25 | [HR: approved leave per person](25-hr-leave/) | metadata, needs metadata | 563 | 312 | 472 | 433 | 473 |
| 26 | [IoT tags: low battery](26-iot-batteries/) | metadata, needs metadata | 532 | 318 | 474 | 424 | 447 |
| 27 | [API: slow endpoints](27-api-latency/) | metadata, needs metadata | 358 | 273 | 390 | 376 | 408 |
| 28 | [Menu: vegan dishes under 25 PLN](28-menu-vegan/) | metadata, needs metadata | 305 | 291 | 357 | 337 | 380 |
| 29 | [Library: overdue loans](29-library-overdue/) |  | 377 | 279 | 417 | 393 | – |
| 30 | [Company cars: service due](30-fleet-service/) | metadata | 496 | 316 | 452 | 422 | 443 |
| 31 | [Shopping cart: total after discounts](31-cart-total/) | metadata, needs metadata | 207 | 215 | 336 | 324 | 352 |
| 32 | [Survey: share of agreement](32-survey-agree/) | metadata, needs metadata | 354 | 340 | 421 | 416 | 460 |
| 33 | [Football: most goals scored](33-football-goals/) | metadata | 427 | 357 | 402 | 371 | 381 |
| 34 | [Energy meter: kWh per day](34-energy-kwh/) | metadata, needs metadata | 506 | 342 | 472 | 446 | 487 |
| 35 | [Job board: remote and well paid](35-jobs-remote/) | metadata | 464 | 300 | 442 | 418 | 456 |
| 36 | [GitHub: open bugs](36-github-bugs/) |  | 633 | 481 | 512 | 435 | – |
| 37 | [Support: SLA breaches](37-support-sla/) | metadata, needs metadata | 498 | 303 | 449 | 407 | 468 |
| 38 | [Exchange rates: convert 500 EUR](38-fx-rates/) | metadata | 178 | 202 | 320 | 309 | 335 |
| 39 | [Reviews: rating of verified buyers](39-reviews-verified/) | metadata, needs metadata | 406 | 266 | 404 | 369 | 434 |
| 40 | [Office: rooms for 8 with a projector](40-meeting-rooms/) | metadata | 285 | 279 | 343 | 328 | 338 |
| 41 | [Portfolio: profit per position](41-portfolio-pnl/) | metadata | 274 | 236 | 357 | 353 | 365 |
| 42 | [Parking: free spots per level](42-parking-free/) | metadata, needs metadata | 545 | 331 | 483 | 435 | 455 |
| 43 | [Newsletter: campaigns above 25 % opens](43-newsletter-opens/) | metadata, needs metadata | 392 | 277 | 397 | 383 | 415 |
| 44 | [DNS zone: short TTLs](44-dns-ttl/) | metadata | 277 | 235 | 361 | 343 | 365 |
| 45 | [Timesheets: hours per project](45-timesheets-hours/) | metadata, needs metadata | 479 | 265 | 417 | 369 | 380 |
| 46 | [CI: failed runs per branch](46-ci-failures/) | metadata, needs metadata | 610 | 344 | 498 | 450 | 486 |
| 47 | [Nutrition: protein per portion](47-nutrition-protein/) | metadata, needs metadata | 216 | 204 | 322 | 316 | 345 |
| 48 | [Shop orders: status codes, cents and test orders](48-orders-meta/) | metadata, needs metadata | 617 | 363 | 507 | 471 | 597 |
| 49 | [Sensors: tenths of a degree, UTC times, calibrating](49-sensors-meta/) | metadata, needs metadata | 593 | 424 | 559 | 535 | 658 |
| 50 | [Staff: levels as codes, monthly salaries, contractors](50-staff-meta/) | metadata, needs metadata | 504 | 300 | 450 | 408 | 550 |
| 51 | [Inventory: reorder levels and discontinued items](51-inventory-meta/) | metadata, needs metadata | 441 | 283 | 419 | 389 | 483 |
| 52 | [Flat table: users](52-users-table/) | feature | 266 | 232 | 364 | 340 | – |
| 53 | [Nested records: orders with customer and items](53-nested-orders/) | feature | 366 | 315 | 404 | 385 | – |
| 54 | [Agent tool result: web search hits](54-tool-result/) | feature | 238 | 242 | 374 | 352 | – |
| 55 | [Time series: a week of metrics](55-time-series/) | feature | 335 | 276 | 409 | 393 | – |
| 56 | [Logs: which service is failing?](56-logs/) | feature | 404 | 292 | 426 | 392 | – |
| 57 | [Irregular data: a record that does not fit the header](57-irregular/) | feature | 205 | 233 | 349 | 327 | – |
| 58 | [Type overrides: values that differ from the header](58-type-override/) | feature | 199 | 210 | 329 | 322 | – |
| 59 | [Lists inside records: repositories with topics](59-lists-in-records/) | feature | 271 | 279 | 354 | 335 | – |
| 60 | [Lists of lists: a distance matrix](60-matrix/) | feature | 161 | 217 | 318 | 307 | – |
| 61 | [Missing values: support tickets](61-nulls/) | feature | 276 | 272 | 365 | 340 | – |
| 62 | [Names with spaces and symbols](62-special-names/) | feature | 194 | 212 | 330 | 319 | – |
| 63 | [Named types: @User defined once, used three times](63-named-types/) | feature, metadata | 198 | 221 | 343 | 327 | 339 |
| 64 | [Comments, attributes and tags](64-metadata/) | feature, metadata | 185 | 195 | 311 | 301 | 350 |
| 65 | [Schema and instance metadata](65-schema-metadata/) | feature, metadata | 232 | 252 | 345 | 334 | 437 |
| 66 | [Calendar: lists of [start, end] pairs](66-calendar/) | feature | 244 | 288 | 359 | 344 | – |
