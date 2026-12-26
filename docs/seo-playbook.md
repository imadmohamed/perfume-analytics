# Ceylon Dusk: SEO and AI search playbook

Goal: be the first result people in Sri Lanka see for the perfumes we sell, and be named by ChatGPT, Claude and Gemini. Nobody can promise a first place. We work on what we control and measure the rest.

## Rules that are never broken

- Facts only. No invented reviews, ratings, awards, stock sources, sales numbers or "best in Sri Lanka" claims.
- Blog articles are added as drafts only (no `status:` line in the file). The owner reads and publishes them.
- Prices, stock, delivery time, return rules and the "100% original" promise change only when the owner says so.
- No email, message, post, directory entry, account or paid tool. No bought or exchanged links, no comment spam, no hidden text, no copied text or pictures, no pages made only to hold keywords.
- No design change: colours, fonts, layout and pictures stay. A small text or link block in the present style is fine.
- This repository is public: no email addresses of people, no private admin address, no keys, no customer data.
- At most one live update a day. All tests must pass first. If tests fail and the cause is not clear, change nothing and report it.
- If nothing useful is left to do on a day, do nothing and say so. Changing pages only to look busy does harm.

## What a work day looks like (Monday, Wednesday, Friday)

1. Read this file and `docs/seo-log.md` (newest first). Do not repeat work.
2. Check the live site: home, one brand page, one perfume page, `/robots.txt`, `/sitemap.xml`. Anything broken comes before everything else.
3. Do two things, one of each kind (the owner asked for both every time):
   - SEO: ONE useful thing from the weekday list, or finish what the log says is open.
   - AEO (answers in ChatGPT, Claude, Gemini and Google's AI results): take ONE real question a buyer in Sri Lanka asks. See which pages answer it now. Give a true, short, complete answer on the right page of ours (answer in the first sentence, then the detail, with price, size, delivery or notes where they matter), and make sure the search data on that page says the same.
   One good change may serve both. Put both in one push.
4. Run the tests, push, check it live. Write the log: date, what, why, what to look at next.

| Day | Work |
| Monday | Look and improve: search the target phrases, note who is above us and what their page answers that ours does not. Note our place, or "not seen". Then make one or two perfume or brand pages clearer and more helpful than theirs. |
| Wednesday | Words and links: write one article draft that answers a real question buyers in Sri Lanka ask (not one we already have). Link articles, perfumes and brand pages to each other. |
| Friday | Health and a deeper AEO look: ask five buyers' questions as a web search and note which pages are quoted and whether we are. Check speed on a phone, pictures, structured data and broken links. Then the week report for the owner: what was done, what moved, the ONE thing only he can do that would help most. |

Note (26 Dec 2026, owner's wish): buyers never read the word "pre-order". Perfumes not in stock are ordered like the others and marked with their delivery time, 10 to 15 days.

## Target phrases

- Per perfume: "<brand> <name> price in Sri Lanka", "<name> Sri Lanka" (Khamrah, Yara, Asad, 9 PM, Hawas, Club de Nuit first)
- Per brand: "Lattafa perfumes Sri Lanka", Afnan, Rasasi, Armaf
- Wide: "Arabian perfumes Sri Lanka", "original perfumes Sri Lanka", "perfume cash on delivery Sri Lanka", "perfumes for men / women Sri Lanka"
- Questions: is it original, how long does it last, which is best for hot weather, X or Y

## How the site is built

- `server/services/share.js`: titles, descriptions, structured data, brand and kind pages, sitemap, robots
- `server/services/productView.js`: the perfume page and its quick answers
- `server/content/pages/*.md` information pages, `server/content/blog/N-slug.md` article drafts (head lines: title, description, cover, products)
- `server/services/indexnow.js`: tells Bing and others about changed pages by itself
- Tests: `npm install`, then `npm test`
- A push to `main` goes live by itself (about 20 seconds without the site). A commit that only changes `docs/` must have `[skip render]` in its message.

## What only the owner can do

Instagram, Facebook and TikTok pages that link to the shop; a Google Business Profile ONLY if buyers can meet the shop in person (Google does not allow it for online-only shops); real reviews from real buyers; real photos of the stock; prices; a phone or WhatsApp number on the site; a look at Search Console once a week.
