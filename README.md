# personal-site

Personal site. Static HTML/CSS/JS plus four small Vercel functions in `api/`.
Content lives in a Redis database (Upstash, connected through Vercel); images and videos in Vercel Blob.

## Edit the live site

1. Go to `<your-site>/#/admin` and type the password.
2. Press **Edit** (top right). Only you see it; visitors get no Edit button, and the server refuses their writes.

- Click any text on the page and type. Enter finishes a field.
- The panel on the right edits everything else: links, images, list order.
- **Save** (or Cmd-S) stores everything in the database; the live site shows it at once. The last 30 saved versions are kept in the database (`site:history`).
- **Discard** throws away unsaved edits. **Sign out** is at the bottom of the panel.
- If you saved from another tab or device in the meantime, Save tells you. Save again to overwrite, or Discard to load the newer version.
- Sign-in lasts 30 days. Ten wrong passwords lock that network out for 15 minutes.

Until the first save, the site shows `js/content.js` (the starter content).

## Setup (once)

Vercel project settings → Environment Variables:

| Name | What |
|---|---|
| `EDIT_PASSWORD` | Your editing password |
| `SESSION_SECRET` | 32+ random characters; signs the sign-in cookie |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Added automatically when you connect an Upstash Redis database (Storage tab) |
| `BLOB_READ_WRITE_TOKEN` | Added automatically when you connect a Blob store (Storage tab) |

Changing `EDIT_PASSWORD` or `SESSION_SECRET` signs every browser out. Redeploy after changing them.

Your copy of the password lives in `.env.owner` (never committed or uploaded). Keep it out of `.env.local`: `vercel link`, `vercel env pull` and `vercel blob create-store` rewrite `.env.local` and drop anything not stored on Vercel.

To change the password: edit `.env.owner`, then
`vercel env add EDIT_PASSWORD production --value "$(grep ^EDIT_PASSWORD= .env.owner | cut -d= -f2-)" --sensitive --force --yes && vercel deploy --prod`.

## Blog posts and projects

Every post has its own page (`#/blog/<slug>`), and so does every project (`#/projects/<slug>`).

- **New post:** press Edit, then **New post** in the Blog section. It opens the new post.
- **Write:** on a post's page in edit mode, the body becomes a writing box (Markdown). The toolbar has heading, bold, italic, link, list, quote, and image/video. ⌘B, ⌘I, ⌘K work.
- **Images and videos:** drop or paste them into the writing box, or use the button. They upload to Vercel Blob. A YouTube or Vimeo link on its own line becomes a player.
- **Project media:** on a project's page in edit mode, **Add images or videos** uploads to its gallery. Click a caption to type it. The first image or video is the project's cover on the home page.
- **Delete:** the Delete button on the post or project page (click twice).
- Uploads: PNG, JPG, GIF, WebP, AVIF, MP4, WebM, MOV; up to 100 MB each. For longer videos use YouTube or Vimeo.
- The page address comes from the title and is fixed when you first save, so links don't break if you rename later. Change it in the panel (Slug).

## Dj_Mar

**Dj_Mar** in the top bar (or key 6) opens its own page at `#/dj`. It's a placeholder ("Coming soon."), built in `djView()` in `js/reader.js`.

The site no longer plays music. The old song list and playlist link are still in the database under `music`, unused and hidden from the editor panel, in case the Dj_Mar page wants them.

## The blackboard

The right side of the page is a blackboard the full height of the window (on phones it's a tall board at the end of the page). Any visitor can draw on it in chalk and press **save**; the drawing is stored and everyone after them sees it. Older drawings fade a little so the newest read on top.

- The board keeps the newest 60 drawings; older ones drop off.
- Limits: 8 saves an hour and 12 a day from one address, 500 a day from everyone, 2,000 points per drawing.
- Everyone gets the board through a 10-second shared cache, so a new drawing or a deletion reaches other visitors within about 20 seconds.
- **Cleaning up:** sign in, press **Edit**, then **Hide panel** so the board is clear. Click a line to pick that drawing (it turns red), then **delete picked**. **wipe board** (press twice) clears everything.
- The board is a different shape on every screen. Each drawing is stored as fractions of the board plus the board's shape, so on any screen it keeps its own shape and size relative to the board, sits in the same relative spot, and is never cut off. No names or addresses are stored with drawings.

## Deploy and test

```sh
npm install
npm test          # API tests (in-memory database, no network)
vercel --prod     # deploy
vercel dev        # run locally against the same database (edits there are live)
```

`npm run vendor` rebuilds `js/vendor/blob-upload.js` (the browser upload library) after upgrading `@vercel/blob`.

## What's where

| File | Does |
|---|---|
| `api/content.js` | Read (anyone) and save (owner) the site content |
| `api/session.js` | Sign in / out |
| `api/upload.js` | Upload tokens for Vercel Blob (owner) |
| `api/board.js` | The blackboard: read and draw (anyone, rate limited), delete or wipe (owner) |
| `api/_lib/` | Password check, database, validation, blackboard storage |
| `js/content.js` | Starter content, shown until the first save |
| `js/editor.js` | Sign-in box, edit mode, inline editing, save, uploads |
| `js/editor-form.js` | The editor panel's form, playlist import |
| `js/reader.js` | Post and project pages, the Dj_Mar page |
| `js/writer.js` | The writing box |
| `js/markdown.js` | Markdown → page |
| `js/media.js` | Images/videos/embeds, page addresses |
| `js/board.js` | The blackboard: chalk drawing, save, owner clean-up |
| `js/render.js` | Builds the home sections from content |
| `js/main.js` | Boot, nav, number-key shortcuts |
