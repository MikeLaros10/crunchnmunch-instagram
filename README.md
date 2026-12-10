# Crunch 'n Munch Instagram

Queue-driven Instagram publishing for **@crunchnmunch.sa**. Posts live as files
in this repository. A scheduled GitHub Actions job publishes them when their
time comes. No server, no subscription.

New here? Start with [SETUP.md](SETUP.md).

---

## How it works

```
queue/*.json  ->  validate  ->  publish to Instagram  ->  published/*.json
media/*.jpg   ->  served over raw.githubusercontent.com
```

A post is a JSON file in `queue/`. Every hour the workflow checks for entries
whose `publishAt` has passed, publishes them, and moves the file to
`published/` with the resulting media id recorded. The queue is the content
calendar, and its history is the posting history.

---

## Adding a post

Create `queue/2027-01-14-shortbread.json`:

```json
{
  "id": "2027-01-14-shortbread",
  "publishAt": "2027-01-14T09:00:00+02:00",
  "type": "image",
  "media": "pack-shortbread.jpg",
  "altText": "A packet of Crunch 'n Munch shortbread biscuits.",
  "caption": "Buttery, short and properly crumbly.\n\n#CrunchnMunch"
}
```

Put the image in `media/`. Commit and push. That is the whole workflow.

Times are in SAST when written with `+02:00`. The job runs hourly, so a post
goes out within the hour of its scheduled time.

### Post types

| `type` | Needs | Notes |
|---|---|---|
| `image` | `media` (jpg) | Single feed image |
| `carousel` | `items` array, 2 to 10 | Counts as one post against the quota |
| `reel` | `media` (mp4/mov), optional `cover` | All API feed video publishes as reels |
| `story` | `media` (jpg or mp4) | Does not count against the feed quota |

### Media rules

- JPEG for images, MP4 or MOV for video
- Aspect ratio between 0.80 (4:5 portrait) and 1.91 (landscape)
- Under 8MB per image
- Filenames without spaces

Anything outside these is rejected by `npm run validate` before it can reach
Instagram.

---

## Commands

```bash
npm run validate       # check the whole queue, change nothing
npm run dry-run        # full pipeline, calls nothing
npm run publish-due    # publish everything due now
npm run whoami         # confirm which account the token belongs to
npm run refresh-token  # extend the token for another 60 days
```

Local runs need `IG_ACCESS_TOKEN`, `IG_USER_ID` and `MEDIA_BASE_URL`. Copy
`.env.example` to `.env` and fill it in. Inside Actions these come from
repository secrets and the media URL is worked out automatically.

---

## Safety rails

- **Validation runs on every push.** A malformed post cannot reach the queue
  unnoticed.
- **Nothing publishes if anything is invalid.** The run stops rather than
  posting a partial set.
- **Stale posts are skipped.** Anything more than 48 hours past its time is
  left alone instead of firing late. Change with `STALE_AFTER_HOURS`.
- **Quota is checked first.** Instagram allows 100 API posts per rolling 24
  hours. The run stops rather than failing halfway.
- **Concurrency is locked.** Two overlapping runs cannot double-post.

---

## What is not here

Comment and DM replies, analytics pull, and follower reporting. All are
possible on the same token and the same client in `src/instagram.js`. They were
left out of version one so the publishing path could be proved first.
