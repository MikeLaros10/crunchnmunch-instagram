/** Validation for queue entries. Catches mistakes before they reach Instagram. */

const MAX_CAPTION = 2200;
const MAX_HASHTAGS = 30;
const MAX_MENTIONS = 20;
const VALID_TYPES = ['image', 'carousel', 'reel', 'story'];
const IMAGE_EXT = ['.jpg', '.jpeg', '.png'];
const VIDEO_EXT = ['.mp4', '.mov'];

function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

function countMatches(text, pattern) {
  return ((text || '').match(pattern) || []).length;
}

/**
 * Returns { errors: string[], warnings: string[] }.
 * Errors block publishing. Warnings are printed and allowed through.
 */
function validatePost(post, { mediaFiles = [] } = {}) {
  const errors = [];
  const warnings = [];
  const has = (file) => mediaFiles.length === 0 || mediaFiles.includes(file);

  if (!post.id) errors.push('Missing id');
  if (!post.type) errors.push('Missing type');
  else if (!VALID_TYPES.includes(post.type)) {
    errors.push(`Unknown type "${post.type}". Use one of: ${VALID_TYPES.join(', ')}`);
  }

  if (!post.publishAt) {
    errors.push('Missing publishAt');
  } else if (Number.isNaN(Date.parse(post.publishAt))) {
    errors.push(`publishAt is not a valid date: ${post.publishAt}`);
  }

  const caption = post.caption || '';
  if (post.type !== 'story') {
    if (!caption.trim()) {
      warnings.push('Caption is empty');
    } else if (caption.length > MAX_CAPTION) {
      errors.push(`Caption is ${caption.length} characters. The limit is ${MAX_CAPTION}.`);
    }

    const hashtags = countMatches(caption, /#[\wÀ-ɏ]+/g);
    if (hashtags > MAX_HASHTAGS) {
      errors.push(`Caption has ${hashtags} hashtags. The limit is ${MAX_HASHTAGS}.`);
    } else if (hashtags > 12) {
      warnings.push(`Caption has ${hashtags} hashtags. Fewer than 12 usually reads better.`);
    }

    const mentions = countMatches(caption, /@[\w.]+/g);
    if (mentions > MAX_MENTIONS) {
      errors.push(`Caption has ${mentions} mentions. The limit is ${MAX_MENTIONS}.`);
    }
  }

  if (post.type === 'image' || post.type === 'story') {
    if (!post.media) {
      errors.push('Missing media');
    } else {
      const ext = extensionOf(post.media);
      const allowed = post.type === 'story' ? [...IMAGE_EXT, ...VIDEO_EXT] : IMAGE_EXT;
      if (!allowed.includes(ext)) {
        errors.push(`Media "${post.media}" has extension "${ext}". Allowed: ${allowed.join(', ')}`);
      }
      if (!has(post.media)) errors.push(`Media file not found in media/: ${post.media}`);
    }
    if (post.type === 'image' && !post.altText) {
      warnings.push('No altText. Alt text helps reach and accessibility.');
    }
  }

  if (post.type === 'reel') {
    if (!post.media) {
      errors.push('Missing media');
    } else {
      const ext = extensionOf(post.media);
      if (!VIDEO_EXT.includes(ext)) {
        errors.push(`A reel needs a video file. Got "${post.media}".`);
      }
      if (!has(post.media)) errors.push(`Media file not found in media/: ${post.media}`);
    }
    if (post.cover && !has(post.cover)) {
      errors.push(`Cover file not found in media/: ${post.cover}`);
    }
  }

  if (post.type === 'carousel') {
    const items = post.items;
    if (!Array.isArray(items)) {
      errors.push('A carousel needs an items array');
    } else if (items.length < 2 || items.length > 10) {
      errors.push(`A carousel needs between 2 and 10 items. Got ${items.length}.`);
    } else {
      items.forEach((item, index) => {
        if (!item.media) {
          errors.push(`Carousel item ${index + 1} is missing media`);
          return;
        }
        const ext = extensionOf(item.media);
        if (![...IMAGE_EXT, ...VIDEO_EXT].includes(ext)) {
          errors.push(`Carousel item ${index + 1} has unsupported extension "${ext}"`);
        }
        if (!has(item.media)) {
          errors.push(`Carousel item ${index + 1} file not found in media/: ${item.media}`);
        }
      });
    }
  }

  return { errors, warnings };
}

export { validatePost, VALID_TYPES, MAX_CAPTION, MAX_HASHTAGS };
