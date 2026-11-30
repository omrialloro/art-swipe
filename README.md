# Art Swipe 🎨

A Tinder-style web app for artworks, built to teach **Supabase** (database) and **Vercel** (hosting).

**Live:** https://art-swipe-psi.vercel.app

- Swipe **right** = like, **left** = dislike (or use the buttons, or ← / → keys)
- **Tap** a card to open it. Inside, swipe between three panels: **Artwork → About → Artist**
- Everything the user does is written to a Postgres database: their profile, every swipe, and every inner-panel visit, with timings.

No framework and no build step. It's plain HTML, CSS and JavaScript, so students can read every line.

```
art-swipe/
├── index.html            the three screens + detail view
├── style.css
├── app.js                all logic (read the comments, top to bottom)
├── config.js             ← your Supabase URL + anon key go here
├── data/catalogue.json   the artworks + artists (source of truth)
├── scripts/make-seed.mjs turns catalogue.json into seed.sql
└── supabase/
    ├── schema.sql        tables + security rules
    └── seed.sql          the 16 artworks (generated)
```

---

## 1. Run it locally (demo mode, no database needed)

```bash
cd art-swipe
python3 -m http.server 5173
```

Open http://localhost:5173. A yellow banner says **Demo mode**. Open the browser **console** to watch every row the app *would* insert. They are also in `window.demoRows`.

## 2. Create the database (Supabase)

1. Create a free project at https://supabase.com.
2. Go to **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**.
3. Open a new query, paste `supabase/seed.sql`, and click **Run**.
4. Go to **Project Settings → API Keys** (or **Connect**). Copy the **Project URL** and the browser-safe key into `config.js`. Newer projects call it the **publishable** key (`sb_publishable_…`), and older ones call it the **anon public** key. Either one works.
5. Reload the page. The banner disappears, and the rows now show up in **Table Editor**.

> ⚠️ Only ever put the **publishable / anon** key in the browser. Never use the **secret / service_role** key, because it bypasses all security.

## 3. Deploy (Vercel)

This repo is connected to Vercel, so **every push to `main` deploys automatically**:

```bash
git add -A && git commit -m "describe your change" && git push
```

Pushes to other branches get their own preview URL. That's handy for students trying out changes without touching the live site.

To set up your own copy: fork the repo, then on vercel.com go to **Add New → Project**, import your fork, and click **Deploy**. It's a static site, so it needs no configuration.

## 4. Results dashboard

Open **`/dashboard.html`** (the app links to it on the last screen). It shows like rates per artwork, decision time through the deck, time spent on each detail panel, hesitation, and who took part. It refreshes every 20 seconds.

To set it up, run `supabase/dashboard.sql` once in the SQL Editor. Add `?sample` to the URL to preview it with made-up data.

**How it stays private:** the dashboard can't read the research tables either. Instead it calls one database function, `dashboard_stats()`. The function runs with the owner's rights (`security definer`) but returns **only aggregates**: counts, percentages and medians, never a single participant's row. Participants with country `TEST` are left out.

---

## The data model

```
artists 1───* artworks 1───* swipes *───1 participants
                       1───* detail_events *───1 participants
```

| table | one row per… | key columns |
|---|---|---|
| `artists` | artist | name, years, nationality, movement, bio |
| `artworks` | artwork | title, year, medium, description, image_url, **artist_id → artists** |
| `participants` | person | gender, birth_year, country, art_interest (1–5), museum_visits, art_education, *+ silently: device_type, screen size, language, timezone, user agent* |
| `swipes` | decision on a card | direction, **position** in the shuffled deck, input_method (drag/button/keyboard), **decision_ms**, opened_details, details_ms, panels_viewed, **drag_reversals** |
| `detail_events` | visit to an inner panel | panel (artwork/about/artist), panel_order, **dwell_ms**, exit_via (swipe/tap/close) |

### The hidden behaviour data, explained

- **`decision_ms`** is the time from *the image actually appearing* to the swipe. It does not start when the card is created, so slow Wi-Fi doesn't count as thinking time. Time while the tab is hidden is excluded. It includes any time spent in the detail view.
- **`details_ms` / `panels_viewed`** record how long they spent looking closer, and how many of the three panels they saw.
- **`drag_reversals`** counts how often the finger changed direction mid-drag. Think of it as a hesitation signal.
- **`position`**: the deck is shuffled for every person, so we can separate "this artwork is liked" from "the first cards are liked".
- **`session_id`** is new on each page load. **`participant_id`** stays in `localStorage`, so a returning visitor skips the form.

## Security: why the app can write but never read user data 🔐

The public key sits in `config.js`, so **anyone can see it**. Requests made with it run as the Postgres role `anon`. `schema.sql` protects the data in two layers:

- **GRANT** decides whether `anon` may touch a table at all, and with which commands.
- **Row Level Security (RLS)** policies decide *which rows* it may touch.

The result:

| table | anon can SELECT? | anon can INSERT? |
|---|---|---|
| artists, artworks | ✅ | ❌ |
| participants, swipes, detail_events | ❌ | ✅ |

So a visitor can add their own answers but can't download anyone else's. Only you can see the results, in the dashboard.

A side effect worth discussing in class: since the app can't read the participants table, it can't ask the database "what id did you give my new row?" That's why the **browser generates the UUID itself** (`crypto.randomUUID()`) and sends it along with the insert.

---

## Analysis queries (run them in the SQL Editor)

**Most liked artworks**
```sql
select a.title, count(*) as swipes,
       round(100.0 * avg((s.direction = 'like')::int), 1) as like_pct,
       round(avg(s.decision_ms)) as avg_ms
from swipes s join artworks a on a.id = s.artwork_id
group by a.title
order by like_pct desc;
```

**Decision speed by gender and age group**
```sql
select p.gender,
       (extract(year from now())::int - p.birth_year) / 10 * 10 as age_group,
       count(*) as swipes,
       round(avg(s.decision_ms)) as avg_ms,
       round(100.0 * avg((s.direction = 'like')::int), 1) as like_pct
from swipes s join participants p on p.id = s.participant_id
group by 1, 2
order by 1, 2;
```

**Does looking closer make people like it more?**
```sql
select opened_details,
       count(*) as swipes,
       round(100.0 * avg((direction = 'like')::int), 1) as like_pct
from swipes
group by opened_details;
```

**Which inner panel holds attention longest?**
```sql
select panel, count(*) as visits,
       round(avg(dwell_ms)) as avg_ms,
       percentile_cont(0.5) within group (order by dwell_ms) as median_ms
from detail_events
group by panel;
```

**Do people get faster as they go? (fatigue / learning)**
```sql
select position, round(avg(decision_ms)) as avg_ms
from swipes group by position order by position;
```

**Fast vs. hesitant decisions**
```sql
select drag_reversals > 0 as hesitated, direction, count(*)
from swipes where input_method = 'drag'
group by 1, 2 order by 1, 2;
```

## Adding more art

Add entries to `data/catalogue.json`. Use a `file` name from Wikimedia Commons, and prefer public-domain works. Then run:

```bash
node scripts/make-seed.mjs
```

and run the new `supabase/seed.sql` in the SQL Editor. It is safe to re-run. Existing rows are updated, and collected swipes are not touched.

## Ideas for student exercises

- Add a "super like" (swipe up) and a new value in the `direction` check constraint.
- Add a results page that shows each user how their taste compares to everyone else. This needs a new, carefully designed SELECT policy or an RPC function.
- Record image zoom/pinch in the artwork panel as a new behaviour event.
- Add Supabase Auth so participants can log in from several devices.
