# Helping Hands of Goose Creek: website

A fully static site. Content lives in JSON, the design lives in templates, and a small build script turns them into HTML. There are no dependencies to install.

## Everyday use

| I want to… | Do this |
| --- | --- |
| Change hours, phone, address, partners | Edit `content/site.json` |
| Change events, team or needed items | Edit `content/events.json`, `team.json` or `needs.json` |
| Change the words or photos on a page | Edit `content/pages/<page>.json` |
| Put up an alert | Edit `content/alert.json` |
| Change colors, fonts, text sizes or the logo | Edit `content/design.json` |
| Build the site into `dist/` | `npm run build` |
| Run the checks | `npm test` |

Hours are written once, in `content/site.json`. Every page, the phone ribbon and the "Open today" line are worked out from that list. Inside any text you can write `{phone}`, `{email}`, `{street}`, `{hours}`, or the times of one slot by its ID, such as `{hours.thursday}`.

Links are `page:get-food`, `phone`, `email`, or a full `https://` address.

## How it fits together

| Folder | What it is |
| --- | --- |
| `content/` | All the words, photos and settings. The only folder a CMS should ever write to, besides new photos in `assets/img/`. |
| `templates/` | The design: `layout.html`, shared `partials/`, and one file per page section in `sections/`. |
| `build/engine.mjs` | Turns templates + content into HTML. No file access, so a CMS can reuse it for live previews. |
| `build/design.mjs` | Works out every tint from the three brand colors, checks they can be read, and does the date math for events and alerts. |
| `build/layout.mjs` | Pages, sections and page templates. |
| `build/text.mjs` | Styled words: reads and writes the marks below, and makes their CSS. |
| `build/validate.mjs` | Checks content against `cms.config.json`. An error stops the build, so the live site keeps its last good version. |
| `cms.config.json` | What can be edited, with labels, limits and field types. |

## Dates

Nothing needs rebuilding when a day passes. Each page carries its own dates and checks them against today in the site's time zone, so an alert, a past event or the fundraiser goes away by itself. With scripts turned off, visitors see what was right when the site was last built.

An event repeats every week, or in the same week every month (a 5th Friday means the last one). Repeating events skip holiday closures.

## Colors

`content/design.json` has three brand colors. The other tints are listed in `cms.config.json` under `design.shades`, each as "like this one, but from that brand color". A tint keeps its own lightness when the brand color changes, so text stays readable. The pairs in `design.readable` must reach a contrast of 4.5 to 1, or the build stops.

## Text sizes

`content/design.json` also picks how big headings (`head`), handwritten lines (`hand`) and everything else (`body`) are. The choices are in `cms.config.json` under `design.sizes`, as multiples of the original with a gentler step for phones. Every `font-size` in a template has to follow one of them, like `calc(28px * var(--size-hand))`. A test checks that.

## Styled words

Any text in a page's sections can carry a little styling. It stays one plain string:

| Write | Get |
| --- | --- |
| `**bold**`, `*italic*` | bold, italic |
| `[our events](page:events)` | a link |
| `[today only](color:marker)` | a color for just those words |
| `::large hand::Come and eat` | a size, font or color for the whole text. Only at the very start. |

The names come from `design.text` in `cms.config.json`. A name that isn't listed there stops the build. Sizes are multiples of the design's own size, with a smaller step for phones. Colors and fonts follow the brand settings. Length limits count only the words.

`renderSite({ …, marks: true })` is for the CMS: it notes on each piece of the page which content it came from, so people can click it to edit it. The real build never does this.

Most of that happens by itself. Two tags help with the rest, and print nothing on the real site:

| Write | For |
| --- | --- |
| `<div{{from site.hours}}>` | Something fixed or worked out, like "Open" or "Goose Creek, SC 29445". Clicking it means that content. |
| `<p{{why "The USDA asks for this wording, so it stays as it is."}}>` | Something that has to stay. Clicking it shows the reason. |

A test goes through every page and fails if anything a visitor can see has neither.

## Sections and pages

- `sections.<type>.top` marks a section that opens a page. It always stays first.
- `sections.<type>.add` marks one people can add, with starter words in `[[double brackets]]`. The build stops while any are left.
- `pageTemplates` are the starting points for new pages. A page added in the CMS is a file in `content/pages/` with a `label`.

## The pages around the pages

`build/extras.mjs` makes what every finished site needs, and the CMS never sees it:

- `404.html`, in the site's own design, for any address that doesn't exist. Its words are at the top of that file, and its look is `templates/sections/not-found.html`.
- `_redirects`, which sends every address from the old WordPress site to the right spot here. Add a line to `MOVED` when something moves.
- Full addresses, `sitemap.xml` and `robots.txt` for search engines, and the picture that shows when someone shares a link (`assets/share.jpg`, 1200 by 630). They all use `homepage` in `package.json`.

Giving, pre-registration, volunteer shifts and court-ordered hours happen on Zeffy, CharityTracker and POINT. This site only links to them, and collects nothing itself. The amount buttons add `?amount=50` to the donation page, which Zeffy fills in.

## Deploying

Cloudflare Workers with static assets, set up in `wrangler.jsonc`. Every push to `main` runs the build and publishes `dist/`.

## Still needed from the client

`npm run build` prints a warning for every placeholder and every link that doesn't go anywhere yet.

## Not real yet

- The pre-register form on Get Food doesn't send anything.
- The donation amounts are for show. The button opens Zeffy's home page.

## Credits

Icons: [Twemoji](https://github.com/jdecked/twemoji) (CC BY 4.0) and [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) (MIT). The Twemoji credit in the footer must stay.
