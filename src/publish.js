#!/usr/bin/env node
/**
 * Crunch 'n Munch Instagram publisher.
 *
 * Reads post definitions from queue/, publishes any that are due,
 * and moves them to published/ with the resulting media id.
 *
 *   node src/publish.js                 publish everything due
 *   node src/publish.js --dry-run       show what would happen, call nothing
 *   node src/publish.js --validate      validate the whole queue and exit
 *   node src/publish.js --post <id>     publish one entry regardless of its date
 *   node src/publish.js --whoami        confirm which account the token belongs to
 */

import { readdir, readFile, writeFile, unlink, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InstagramClient, InstagramError } from './instagram.js';
import { FacebookClient } from './facebook.js';
import { validatePost } from './validate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUEUE_DIR = path.join(ROOT, 'queue');
const PUBLISHED_DIR = path.join(ROOT, 'published');
const MEDIA_DIR = path.join(ROOT, 'media');

/** Posts whose time has passed by more than this are skipped as stale. */
const STALE_AFTER_HOURS = Number(process.env.STALE_AFTER_HOURS || 48);

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};

const options = {
  dryRun: flag('dry-run'),
  validateOnly: flag('validate'),
  whoami: flag('whoami'),
  onlyPost: value('post'),
};

function mediaBaseUrl() {
  if (process.env.MEDIA_BASE_URL) return process.env.MEDIA_BASE_URL.replace(/\/$/, '');
  const repo = process.env.GITHUB_REPOSITORY;
  const ref = process.env.GITHUB_REF_NAME || 'main';
  if (!repo) {
    throw new Error(
      'Cannot work out the media base URL. Set MEDIA_BASE_URL, or run inside GitHub Actions where GITHUB_REPOSITORY is set.'
    );
  }
  return `https://raw.githubusercontent.com/${repo}/${ref}/media`;
}

function urlFor(base, filename) {
  return `${base}/${encodeURIComponent(filename)}`;
}

async function listMedia() {
  if (!existsSync(MEDIA_DIR)) return [];
  const entries = await readdir(MEDIA_DIR, { withFileTypes: true });
  return entries.filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name);
}

async function loadQueue() {
  if (!existsSync(QUEUE_DIR)) return [];
  const names = (await readdir(QUEUE_DIR)).filter((n) => n.endsWith('.json'));
  const posts = [];

  for (const name of names) {
    const filePath = path.join(QUEUE_DIR, name);
    const raw = await readFile(filePath, 'utf8');
    try {
      const post = JSON.parse(raw);
      post.id = post.id || name.replace(/\.json$/, '');
      posts.push({ post, filePath, fileName: name });
    } catch (error) {
      posts.push({ post: null, filePath, fileName: name, parseError: error.message });
    }
  }

  return posts.sort((a, b) => {
    const left = a.post?.publishAt || '';
    const right = b.post?.publishAt || '';
    return left.localeCompare(right);
  });
}

function describeDue(post, now) {
  const when = Date.parse(post.publishAt);
  if (Number.isNaN(when)) return { due: false, reason: 'invalid date' };
  if (when > now) return { due: false, reason: `scheduled for ${post.publishAt}` };
  const hoursLate = (now - when) / 3600000;
  if (hoursLate > STALE_AFTER_HOURS) {
    return { due: false, reason: `stale, ${Math.round(hoursLate)} hours past its time`, stale: true };
  }
  return { due: true };
}

async function archive(entry, result) {
  await mkdir(PUBLISHED_DIR, { recursive: true });
  const record = {
    ...entry.post,
    published: {
      mediaId: result.mediaId,
      publishedAt: new Date().toISOString(),
      permalink: result.permalink || null,
      facebookPostId: result.facebookPostId || null,
    },
  };
  const target = path.join(PUBLISHED_DIR, entry.fileName);
  await writeFile(target, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  await unlink(entry.filePath);
}

async function publishOne(client, post, base) {
  switch (post.type) {
    case 'image':
      return client.publishImage({
        imageUrl: urlFor(base, post.media),
        caption: post.caption,
        altText: post.altText,
        isAiGenerated: post.isAiGenerated,
      });
    case 'reel':
      return client.publishReel({
        videoUrl: urlFor(base, post.media),
        caption: post.caption,
        coverUrl: post.cover ? urlFor(base, post.cover) : undefined,
        shareToFeed: post.shareToFeed !== false,
        isAiGenerated: post.isAiGenerated,
      });
    case 'carousel':
      return client.publishCarousel({
        caption: post.caption,
        isAiGenerated: post.isAiGenerated,
        items: post.items.map((item) => {
          const isVideo = /\.(mp4|mov)$/i.test(item.media);
          return {
            imageUrl: isVideo ? undefined : urlFor(base, item.media),
            videoUrl: isVideo ? urlFor(base, item.media) : undefined,
            altText: item.altText,
          };
        }),
      });
    case 'story': {
      const isVideo = /\.(mp4|mov)$/i.test(post.media);
      return client.publishStory({
        imageUrl: isVideo ? undefined : urlFor(base, post.media),
        videoUrl: isVideo ? urlFor(base, post.media) : undefined,
      });
    }
    default:
      throw new InstagramError(`Cannot publish unknown type "${post.type}"`);
  }
}


/**
 * Mirror a post onto the Facebook Page. Best effort by design: the Instagram
 * post is already live by the time this runs, so a failure here is reported
 * and swallowed rather than allowed to fail the run and trigger a re-publish.
 */
async function crossPostToFacebook(fb, post, base) {
  if (!fb.enabled) return null;
  if (post.facebook === false) {
    console.log('   facebook: skipped, this entry opts out');
    return null;
  }
  if (post.type === 'story') {
    console.log('   facebook: skipped, stories are not mirrored');
    return null;
  }

  try {
    let postId;
    if (post.type === 'image') {
      postId = await fb.publishPhoto({ imageUrl: urlFor(base, post.media), caption: post.caption });
    } else if (post.type === 'reel') {
      postId = await fb.publishVideo({ videoUrl: urlFor(base, post.media), caption: post.caption });
    } else if (post.type === 'carousel') {
      const images = post.items.filter((item) => !/\.(mp4|mov)$/i.test(item.media));
      if (images.length !== post.items.length) {
        console.log('   facebook: carousel has video, posting the images only');
      }
      postId = await fb.publishCarousel({
        imageUrls: images.map((item) => urlFor(base, item.media)),
        caption: post.caption,
      });
    } else {
      console.log(`   facebook: skipped, no handler for type "${post.type}"`);
      return null;
    }
    console.log(`   facebook: posted, id ${postId}`);
    return postId;
  } catch (error) {
    console.warn(`   WARN  facebook post failed: ${error.message}`);
    console.warn('         The Instagram post is live. Facebook can be retried by hand.');
    return null;
  }
}

async function main() {
  const client = new InstagramClient({
    accessToken: process.env.IG_ACCESS_TOKEN,
    userId: process.env.IG_USER_ID,
    dryRun: options.dryRun || options.validateOnly,
  });

  const facebook = new FacebookClient({
    accessToken: process.env.FB_PAGE_TOKEN,
    pageId: process.env.FB_PAGE_ID,
    dryRun: options.dryRun || options.validateOnly,
  });

  if (options.whoami) {
    const me = await client.whoami();
    console.log(JSON.stringify(me, null, 2));
    try {
      const quota = await client.publishingQuota();
      console.log(`\nPublishing quota: ${quota.used} of ${quota.limit} used in the last 24 hours.`);
    } catch (error) {
      console.warn(`\nWARN  quota endpoint did not answer: ${error.message}`);
    }
    if (facebook.enabled) {
      try {
        const page = await facebook.whoami();
        console.log(`\nFacebook Page: ${page.name} (${page.id}), ${page.fan_count} followers.`);
      } catch (error) {
        console.warn(`\nWARN  Facebook page check failed: ${error.message}`);
      }
    } else {
      console.log('\nFacebook: not configured. Set FB_PAGE_ID and FB_PAGE_TOKEN to mirror posts.');
    }
    return 0;
  }

  const mediaFiles = await listMedia();
  const entries = await loadQueue();

  if (entries.length === 0) {
    console.log('Queue is empty. Nothing to publish.');
    return 0;
  }

  console.log(`Queue: ${entries.length} entries, ${mediaFiles.length} media files.`);
  console.log(facebook.enabled ? 'Facebook mirroring: on.\n' : 'Facebook mirroring: off, no page credentials set.\n');

  let invalid = 0;
  for (const entry of entries) {
    if (entry.parseError) {
      console.error(`  ERROR ${entry.fileName}: cannot parse JSON. ${entry.parseError}`);
      invalid += 1;
      continue;
    }
    const { errors, warnings } = validatePost(entry.post, { mediaFiles });
    entry.errors = errors;
    if (errors.length) {
      invalid += 1;
      console.error(`  ERROR ${entry.fileName}:`);
      errors.forEach((e) => console.error(`      - ${e}`));
    }
    warnings.forEach((w) => console.warn(`  WARN  ${entry.fileName}: ${w}`));
  }

  if (options.validateOnly) {
    console.log(`\nValidation finished. ${invalid} of ${entries.length} entries have errors.`);
    return invalid === 0 ? 0 : 1;
  }

  if (invalid > 0) {
    console.error(`\nRefusing to publish. Fix the ${invalid} invalid entries first.`);
    return 1;
  }

  const base = mediaBaseUrl();
  const now = Date.now();

  const due = entries.filter((entry) => {
    if (options.onlyPost) return entry.post.id === options.onlyPost;
    const state = describeDue(entry.post, now);
    if (!state.due) console.log(`  skip  ${entry.post.id}: ${state.reason}`);
    return state.due;
  });

  if (due.length === 0) {
    console.log('\nNothing is due right now.');
    return 0;
  }

  // The quota guard is a safety net for high-volume publishing. At a few posts
  // a week it should never bind, so a failure to read it must not block a run.
  let remaining = Infinity;
  try {
    const quota = await client.publishingQuota();
    remaining = quota.limit - quota.used;
    console.log(`\nPublishing quota: ${quota.used} of ${quota.limit} used in the last 24 hours.`);
  } catch (error) {
    console.warn(`\nWARN  could not read the publishing quota: ${error.message}`);
    console.warn('      Continuing. Instagram still enforces its own limit of 100 posts per 24 hours.');
  }

  if (!options.dryRun && due.length > remaining) {
    console.error(`Only ${remaining} posts remain in the quota but ${due.length} are due. Stopping.`);
    return 1;
  }

  let published = 0;
  let failed = 0;

  for (const entry of due) {
    const post = entry.post;
    console.log(`\n-> ${post.id} (${post.type})`);
    try {
      const mediaId = await publishOne(client, post, base);
      console.log(`   published, media id ${mediaId}`);
      const facebookPostId = await crossPostToFacebook(facebook, post, base);
      if (!options.dryRun) await archive(entry, { mediaId, facebookPostId });
      published += 1;
    } catch (error) {
      failed += 1;
      console.error(`   FAILED: ${error.message}`);
      if (error.details) console.error(`   details: ${JSON.stringify(error.details)}`);
    }
  }

  console.log(`\nDone. ${published} published, ${failed} failed.`);
  return failed === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`Fatal: ${error.message}`);
    if (error.details) console.error(JSON.stringify(error.details, null, 2));
    process.exit(1);
  });
