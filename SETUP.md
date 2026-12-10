# Setup

Four things to do. Roughly 30 minutes. Steps 2 and 3 need your Facebook and
Instagram logins, so they are yours to do, not something that can be automated.

---

## Before you start: the repository must be public

Instagram fetches media over HTTP when it publishes. It has no credentials for
your repository, so `media/` has to be reachable without a login. That means
this repository must be **public**.

What becomes public: the product images and the caption text. Both end up on a
public Instagram account anyway, so nothing is exposed that was not going to be.

What never becomes public: your access token and account id. Those live in
GitHub Actions secrets, which are encrypted and are not visible in the
repository, in logs, or to anyone browsing it.

If you would rather keep the repository private, set `MEDIA_BASE_URL` to a
public bucket instead (Cloudflare R2 and Backblaze B2 both have free tiers) and
upload `media/` there. Everything else works unchanged.

---

## 1. Create the repository

```bash
cd "Thembisa Trading/crunchnmunch-instagram"
git init
git add .
git commit -m "Instagram publisher for Crunch 'n Munch"
```

Create a new **public** repository on GitHub named `crunchnmunch-instagram`,
then:

```bash
git remote add origin https://github.com/<your-username>/crunchnmunch-instagram.git
git branch -M main
git push -u origin main
```

---

## 2. Create the Meta app

1. Go to `developers.facebook.com` and sign in.
2. **My Apps** then **Create app**.
3. App name: `Crunch n Munch Publisher`. Use your own email.
4. When asked what you want the app to do, choose **Other**, then app type
   **Business**.
5. For the business portfolio, pick **Crunch 'n Munch Biscuits** if it is
   offered. If your access does not allow it, leave it unlinked. The app still
   works for publishing to your own account.

---

## 3. Connect the Instagram account and get a token

1. In the app dashboard, find **Instagram** in the product list and add it.
2. Open **API setup with Instagram login**. This is the path that does not
   require a Facebook Page.
3. Under **Generate access tokens**, click **Add account**.
4. Log in as **crunchnmunch.sa** and authorise the app.
5. Click **Generate token**. Copy it immediately, it is shown once.
6. On the same panel, copy the **Instagram account id** shown next to the
   account. It is a long number.

Permissions the account needs to grant: `instagram_business_basic` and
`instagram_business_content_publish`. Both are requested automatically by that
panel.

**On App Review:** publishing to an account you own and have connected in this
panel works without submitting the app for review. App Review becomes necessary
only if you later want the app to publish on behalf of accounts you do not own.

---

## 4. Add the secrets to GitHub

In the repository: **Settings** then **Secrets and variables** then
**Actions** then **New repository secret**.

| Secret name | Value |
|---|---|
| `IG_ACCESS_TOKEN` | the token from step 3.5 |
| `IG_USER_ID` | the account id from step 3.6 |

---

## 5. Confirm it works

In the repository, open the **Actions** tab, select
**Publish due Instagram posts**, click **Run workflow**, and tick
**Run without calling Instagram**. That runs the whole pipeline in dry-run mode
against the live queue without posting anything.

Read the log. You should see each queued post listed with the date it is
scheduled for.

To confirm the token itself is good, run this locally:

```bash
IG_ACCESS_TOKEN=<token> IG_USER_ID=<id> npm run whoami
```

It should print the username `crunchnmunch.sa` and the account type.

Once that works, the hourly schedule takes over. The first post goes out on
15 December at 09:00.

---

## Keeping the token alive

Nothing to do. The Unified login configuration issues a **system-user access
token**, which does not expire. There is no 60-day refresh and no monthly
reminder.

If the token ever stops working it has been revoked rather than expired, which
happens if the app is removed from the business portfolio or the Instagram
account is disconnected. Regenerate it from the same configuration screen.

---

## When the Page access comes through

None of the above depends on the Facebook Page or the business portfolio. When
the manager grants you full control, nothing here needs changing. What it adds
is Meta Business Suite scheduling, Instagram ads from the account, and
cross-posting to Facebook, all of which sit alongside this rather than
replacing it.
