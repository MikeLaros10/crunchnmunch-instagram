/**
 * Minimal Instagram Graph API client for the Instagram Login path.
 * Host: graph.instagram.com — no Facebook Page required.
 * Zero dependencies; requires Node 18+ for global fetch.
 */

/**
 * Unified login (system-user token) runs on graph.facebook.com.
 * The older Instagram-login path runs on graph.instagram.com.
 * Override with IG_API_HOST if the setup ever changes.
 */
const API_VERSION = process.env.IG_API_VERSION || 'v23.0';
const HOST = (process.env.IG_API_HOST || 'https://graph.facebook.com').replace(/\/$/, '');
const BASE = `${HOST}/${API_VERSION}`;
const ROOT = HOST;

class InstagramError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'InstagramError';
    this.details = details;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class InstagramClient {
  constructor({ accessToken, userId, dryRun = false, logger = console }) {
    if (!dryRun && !accessToken) {
      throw new InstagramError('Missing access token. Set IG_ACCESS_TOKEN.');
    }
    if (!dryRun && !userId) {
      throw new InstagramError('Missing Instagram user id. Set IG_USER_ID.');
    }
    this.accessToken = accessToken;
    this.userId = userId;
    this.dryRun = dryRun;
    this.log = logger;
  }

  async request(method, path, params = {}, { root = false } = {}) {
    const url = new URL(`${root ? ROOT : BASE}${path}`);
    const body = new URLSearchParams();

    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      if (method === 'GET') url.searchParams.set(key, String(value));
      else body.set(key, String(value));
    }

    if (method === 'GET') url.searchParams.set('access_token', this.accessToken);
    else body.set('access_token', this.accessToken);

    if (this.dryRun) {
      const shown = Object.fromEntries(
        [...(method === 'GET' ? url.searchParams : body)].filter(([k]) => k !== 'access_token')
      );
      this.log.log(`  [dry-run] ${method} ${url.pathname} ${JSON.stringify(shown)}`);
      return { id: `dryrun_${Math.random().toString(36).slice(2, 10)}`, status_code: 'FINISHED' };
    }

    const response = await fetch(url, {
      method,
      body: method === 'GET' ? undefined : body,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' },
    });

    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new InstagramError(`Non-JSON response from Instagram (HTTP ${response.status})`, text);
    }

    if (!response.ok || payload.error) {
      const err = payload.error || {};
      throw new InstagramError(
        `Instagram API error: ${err.message || `HTTP ${response.status}`}`,
        { status: response.status, code: err.code, subcode: err.error_subcode, type: err.type, path }
      );
    }

    return payload;
  }

  /** How many of the 100 API posts in the rolling 24 hours have been used. */
  async publishingQuota() {
    const result = await this.request('GET', `/${this.userId}/content_publishing_limit`, {
      fields: 'quota_usage,config',
    });
    const row = (result.data && result.data[0]) || {};
    return { used: row.quota_usage ?? 0, limit: row.config?.quota_total ?? 100 };
  }

  /** Create a media container. Returns the container id. */
  async createContainer(params) {
    const result = await this.request('POST', `/${this.userId}/media`, params);
    if (!result.id) throw new InstagramError('Container creation returned no id', result);
    return result.id;
  }

  /**
   * Poll a container until Instagram finishes processing it.
   * Images are usually instant; video and reels take longer.
   */
  async waitForContainer(containerId, { timeoutMs = 300000, intervalMs = 5000 } = {}) {
    if (this.dryRun) return 'FINISHED';
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const result = await this.request('GET', `/${containerId}`, {
        fields: 'status_code,status',
      });
      const status = result.status_code;

      if (status === 'FINISHED') return status;
      if (status === 'ERROR' || status === 'EXPIRED') {
        throw new InstagramError(`Container ${containerId} ended in state ${status}`, result.status);
      }
      await sleep(intervalMs);
    }
    throw new InstagramError(`Container ${containerId} did not finish within the timeout`);
  }

  /** Publish a finished container. Returns the published media id. */
  async publishContainer(containerId) {
    const result = await this.request('POST', `/${this.userId}/media_publish`, {
      creation_id: containerId,
    });
    if (!result.id) throw new InstagramError('Publish returned no media id', result);
    return result.id;
  }

  /** Single image post. */
  async publishImage({ imageUrl, caption, altText, isAiGenerated }) {
    const containerId = await this.createContainer({
      image_url: imageUrl,
      caption,
      alt_text: altText,
      is_ai_generated: isAiGenerated ? 'true' : undefined,
    });
    await this.waitForContainer(containerId);
    return this.publishContainer(containerId);
  }

  /** Reel. Instagram shares all API-published feed video as reels. */
  async publishReel({ videoUrl, caption, coverUrl, shareToFeed = true, isAiGenerated }) {
    const containerId = await this.createContainer({
      media_type: 'REELS',
      video_url: videoUrl,
      caption,
      cover_url: coverUrl,
      share_to_feed: shareToFeed ? 'true' : 'false',
      is_ai_generated: isAiGenerated ? 'true' : undefined,
    });
    await this.waitForContainer(containerId);
    return this.publishContainer(containerId);
  }

  /** Carousel of 2 to 10 images or videos. Counts as a single post against the quota. */
  async publishCarousel({ items, caption, isAiGenerated }) {
    if (!Array.isArray(items) || items.length < 2 || items.length > 10) {
      throw new InstagramError('A carousel needs between 2 and 10 items');
    }

    const childIds = [];
    for (const item of items) {
      const isVideo = Boolean(item.videoUrl);
      const childId = await this.createContainer({
        is_carousel_item: 'true',
        media_type: isVideo ? 'VIDEO' : undefined,
        image_url: isVideo ? undefined : item.imageUrl,
        video_url: isVideo ? item.videoUrl : undefined,
        alt_text: item.altText,
      });
      childIds.push(childId);
    }

    for (const childId of childIds) {
      await this.waitForContainer(childId);
    }

    const parentId = await this.createContainer({
      media_type: 'CAROUSEL',
      children: childIds.join(','),
      caption,
      is_ai_generated: isAiGenerated ? 'true' : undefined,
    });
    await this.waitForContainer(parentId);
    return this.publishContainer(parentId);
  }

  /** Story. Stories do not count against the feed publishing quota. */
  async publishStory({ imageUrl, videoUrl }) {
    const containerId = await this.createContainer({
      media_type: 'STORIES',
      image_url: imageUrl,
      video_url: videoUrl,
    });
    await this.waitForContainer(containerId);
    return this.publishContainer(containerId);
  }

  /**
   * Extend a long-lived Instagram user token (legacy graph.instagram.com path only).
   * Not needed for a system-user token, which does not expire.
   */
  async refreshToken() {
    if (!ROOT.includes('graph.instagram.com')) {
      throw new InstagramError(
        'refreshToken applies only to the graph.instagram.com path. A system-user token does not expire.'
      );
    }
    return this.request('GET', '/refresh_access_token', {
      grant_type: 'ig_refresh_token',
    }, { root: true });
  }

  /** Confirm which account the token belongs to. */
  async whoami() {
    return this.request('GET', `/${this.userId}`, {
      fields: 'id,username,account_type,media_count',
    });
  }
}

export { InstagramClient, InstagramError };
