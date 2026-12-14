/**
 * Facebook Page publisher for Crunch 'n Munch.
 *
 * Mirrors a post that has already gone to Instagram onto the Facebook Page.
 * This is deliberately best effort: a Facebook failure must never fail an
 * Instagram run, because by the time this is called the Instagram post is
 * already live and must not be published a second time.
 */

const API_VERSION = process.env.FB_API_VERSION || 'v23.0';
const HOST = (process.env.FB_API_HOST || 'https://graph.facebook.com').replace(/\/$/, '');
const BASE = `${HOST}/${API_VERSION}`;

export class FacebookError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'FacebookError';
    this.details = details;
  }
}

export class FacebookClient {
  constructor({ accessToken, pageId, dryRun = false } = {}) {
    this.accessToken = accessToken;
    this.pageId = pageId;
    this.dryRun = dryRun;
  }

  /** True once both the page id and a page token are present. */
  get enabled() {
    return Boolean(this.accessToken && this.pageId);
  }

  async request(pathname, params = {}, method = 'POST') {
    if (!this.enabled) {
      throw new FacebookError('Facebook is not configured. Set FB_PAGE_ID and FB_PAGE_TOKEN.');
    }

    const url = new URL(`${BASE}/${pathname}`);
    const body = new URLSearchParams();
    for (const [key, raw] of Object.entries(params)) {
      if (raw === undefined || raw === null) continue;
      body.set(key, String(raw));
    }
    body.set('access_token', this.accessToken);

    if (this.dryRun) {
      const shown = new URLSearchParams(body);
      shown.set('access_token', '[redacted]');
      console.log(`   [dry run] ${method} ${url.pathname}?${shown.toString()}`);
      return { id: 'dry-run-facebook-id' };
    }

    let response;
    if (method === 'GET') {
      url.search = body.toString();
      response = await fetch(url, { method: 'GET' });
    } else {
      response = await fetch(url, { method, body });
    }

    const text = await response.text();
    let payload;
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      throw new FacebookError(`Facebook returned a response that is not JSON: ${text.slice(0, 200)}`);
    }

    if (!response.ok || payload.error) {
      const detail = payload.error || {};
      throw new FacebookError(
        detail.message || `Facebook request failed with status ${response.status}`,
        detail
      );
    }

    return payload;
  }

  /** Confirm which Page the token belongs to. */
  async whoami() {
    return this.request(this.pageId, { fields: 'id,name,fan_count,link' }, 'GET');
  }

  /** A single photo with its caption. */
  async publishPhoto({ imageUrl, caption }) {
    const result = await this.request(`${this.pageId}/photos`, {
      url: imageUrl,
      caption,
      published: true,
    });
    return result.post_id || result.id;
  }

  /** A video. Facebook treats the caption as the description. */
  async publishVideo({ videoUrl, caption }) {
    const result = await this.request(`${this.pageId}/videos`, {
      file_url: videoUrl,
      description: caption,
      published: true,
    });
    return result.post_id || result.id;
  }

  /**
   * Several photos as one post. Each photo is uploaded unpublished first,
   * then attached to a single feed post.
   */
  async publishCarousel({ imageUrls, caption }) {
    const mediaIds = [];
    for (const imageUrl of imageUrls) {
      const uploaded = await this.request(`${this.pageId}/photos`, {
        url: imageUrl,
        published: false,
      });
      mediaIds.push(uploaded.id);
    }

    const params = { message: caption };
    mediaIds.forEach((id, index) => {
      params[`attached_media[${index}]`] = JSON.stringify({ media_fbid: id });
    });

    const result = await this.request(`${this.pageId}/feed`, params);
    return result.post_id || result.id;
  }
}
