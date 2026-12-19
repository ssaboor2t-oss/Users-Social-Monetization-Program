import {
  detectPlatformFromUrl,
  EarningTask,
  EscrowCategory,
  TaskCategory,
} from '../types/models';

export type SellableEscrowCategory = Exclude<EscrowCategory, EscrowCategory.ALL>;

export function detectEscrowCategoryFromContent(params: {
  title?: string;
  description?: string;
  previewUrl?: string;
}): { category: SellableEscrowCategory; label: string } | null {
  const url = (params.previewUrl || '').trim().toLowerCase();
  const text = `${params.title || ''} ${params.description || ''} ${url}`.trim().toLowerCase();
  if (text.length < 3) return null;

  // 1. Explicit URL signals first (highest precision)
  if (url) {
    if (url.includes('youtube.com') || url.includes('youtu.be')) {
      return { category: EscrowCategory.YOUTUBE_CHANNEL, label: 'YouTube Channels' };
    }
    if (url.includes('whatsapp.com') || url.includes('wa.me')) {
      return { category: EscrowCategory.WHATSAPP_CHANNEL, label: 'WhatsApp Channels' };
    }
    if (
      url.includes('tiktok.com') ||
      url.includes('instagram.com') ||
      url.includes('instagr.am') ||
      url.includes('facebook.com') ||
      url.includes('fb.com') ||
      url.includes('fb.watch')
    ) {
      const socialLabel = url.includes('tiktok')
        ? 'TikTok Accounts'
        : url.includes('instagram') || url.includes('instagr.am')
          ? 'Instagram Pages'
          : 'Facebook Pages';
      return { category: EscrowCategory.SOCIAL_ACCOUNT, label: socialLabel };
    }
    if (url.includes('play.google.com') || url.includes('apps.apple.com')) {
      return { category: EscrowCategory.WEBSITE_APP_DOMAIN, label: 'Apps & Play Console' };
    }
  }

  // 2. YouTube Channels
  if (
    /\b(youtube|yt\s*channel|yt\s*monetiz|monetized\s*channel|4000\s*watch|4k\s*watch|subscribers?\s*channel|adsense\s*youtube)\b/.test(
      text
    )
  ) {
    return { category: EscrowCategory.YOUTUBE_CHANNEL, label: 'YouTube Channels' };
  }

  // 3. WhatsApp Channels
  if (/\b(whatsapp\s*channel|wa\s*channel|whatsapp\s*group|whatsapp\s*followers?)\b/.test(text)) {
    return { category: EscrowCategory.WHATSAPP_CHANNEL, label: 'WhatsApp Channels' };
  }

  // 4. TikTok / Instagram / Facebook Accounts & Pages
  if (/\b(tiktok|tt\s*account|tiktok\s*id|tiktok\s*shop|live\s*enable)\b/.test(text)) {
    return { category: EscrowCategory.SOCIAL_ACCOUNT, label: 'TikTok Accounts' };
  }
  if (/\b(instagram|insta\s*page|ig\s*page|ig\s*account|reels?\s*page)\b/.test(text)) {
    return { category: EscrowCategory.SOCIAL_ACCOUNT, label: 'Instagram Pages' };
  }
  if (/\b(facebook|fb\s*page|fb\s*group|fb\s*monetiz|meta\s*page|instream\s*ads)\b/.test(text)) {
    return { category: EscrowCategory.SOCIAL_ACCOUNT, label: 'Facebook Pages' };
  }

  // 5. Gaming IDs
  if (
    /\b(pubg|bgmi|free\s*fire|freefire|cod\s*mobile|call\s*of\s*duty|clash\s*of\s*clans|coc\s*id|steam|valorant|fortnite|roblox|gaming\s*id|game\s*account|epic\s*games|uc\s*account)\b/.test(
      text
    )
  ) {
    return { category: EscrowCategory.GAMING_ID, label: 'Gaming IDs' };
  }

  // 6. Websites, AdSense, Domains, Apps & Play Console
  if (
    /\b(website|adsense|blog|domain|\.com|\.pk|\.net|\.org|wordpress|shopify|saas|play\s*console|google\s*play\s*console|android\s*app|ios\s*app|source\s*code|script|web\s*app|apk|app\s*for\s*sale)\b/.test(
      text
    )
  ) {
    const isApp = /\b(play\s*console|android\s*app|ios\s*app|apk|app\s*for\s*sale)\b/.test(text);
    return {
      category: EscrowCategory.WEBSITE_APP_DOMAIN,
      label: isApp ? 'Apps & Play Console' : 'Websites & AdSense',
    };
  }

  // 7. Physical Mobile & Electronics
  if (
    /\b(iphone|samsung|redmi|xiaomi|infinix|tecno|oppo|vivo|realme|oneplus|mobile|phone|laptop|macbook|pc|computer|gpu|airpods|earbuds|smart\s*watch|tablet|ipad)\b/.test(
      text
    )
  ) {
    return { category: EscrowCategory.MOBILE_ELECTRONICS, label: 'Mobile & Electronics' };
  }

  // 8. Fashion & Shoes
  if (
    /\b(shoes?|sneakers?|joggers?|jacket|hoodie|shirt|kurta|suit|dress|handbag|wallet|perfume|watch|glasses|sunglasses|fashion)\b/.test(
      text
    )
  ) {
    return { category: EscrowCategory.FASHION_SHOES, label: 'Fashion & Shoes' };
  }

  // 9. Home & Accessories
  if (
    /\b(lamp|blender|mixer|kitchen|decor|pillow|bedsheet|charger|cable|tripod|ring\s*light|stand|furniture|chair|fan|heater)\b/.test(
      text
    )
  ) {
    return { category: EscrowCategory.HOME_ACCESSORIES, label: 'Home & Accessories' };
  }

  // 10. Other Digital Assets
  if (/\b(ebook|pdf|course|template|canva|license|software|key|digital\s*asset|pack|bundle)\b/.test(text)) {
    return { category: EscrowCategory.OTHER_CUSTOM, label: 'Other Digital Assets' };
  }

  if (url && /^https?:\/\//i.test(url)) {
    return { category: EscrowCategory.WEBSITE_APP_DOMAIN, label: 'Websites & AdSense' };
  }

  return null;
}

/**
 * Resolves the authoritative Earn Feed tab category for any task, preferring the
 * real URL domain over any stale/mismatched platform tag saved on the campaign.
 */
export function resolveEffectiveTaskCategory(task: Pick<
  EarningTask,
  'category' | 'targetUrl' | 'serviceId' | 'isVideoTask' | 'isFollowOrSubscribeTask' | 'title'
>): TaskCategory {
  const detected = detectPlatformFromUrl(task.targetUrl);
  if (detected && detected.isExplicitDomain) {
    if (
      detected.taskCategory === TaskCategory.YOUTUBE_VIDEO ||
      detected.taskCategory === TaskCategory.YOUTUBE_SUBSCRIBE
    ) {
      const svc = (task.serviceId || '').toLowerCase();
      const titleLower = (task.title || '').toLowerCase();
      const isSub =
        task.isFollowOrSubscribeTask ||
        svc.includes('sub') ||
        (titleLower.includes('subscrib') && !task.isVideoTask);
      return isSub ? TaskCategory.YOUTUBE_SUBSCRIBE : TaskCategory.YOUTUBE_VIDEO;
    }
    return detected.taskCategory;
  }
  return task.category;
}
