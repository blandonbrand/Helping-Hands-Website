# Helping Hands of Goose Creek website

Static site for Helping Hands of Goose Creek, a crisis food pantry serving the Tri-County area since 1989.
It's plain HTML and CSS with no build step, hosted on Cloudflare Pages.

## Pages

| File | Page |
| --- | --- |
| `index.html` | Home |
| `get-food.html` | Get Food: first visit, hours, programs, FAQ |
| `get-involved.html` | Get Involved: donate, volunteer, food drives |
| `events.html` | Events: Empty Bowls and the calendar |
| `about.html` | Our Story: history, mission, team, credentials |
| `resources.html` | Resources: 2-1-1, hurricane and unhoused help, food programs |

Images, icons and the logo live in `assets/img/`.

## Deploying

Cloudflare Pages builds from this repo:

- **Framework preset:** None
- **Build command:** leave blank
- **Build output directory:** `/` (the repo root)

Every push to `main` updates the live site. Every pull request gets its own preview link, so changes can be checked before they go live.

## Still needed before launch

Placeholders in `[brackets]` need real content from Helping Hands:

- email address
- event dates, times and locations
- links for the hurricane and unhoused resource lists
- the Zeffy donation form link
- staff headshots
- the street address: 104 or 104B Commerce Place

## Credits

Icons are from Microsoft Fluent Emoji (MIT) and Twemoji (CC BY 4.0, by Twitter/X and contributors).
