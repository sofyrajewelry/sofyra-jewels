export function isVideoUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  if (trimmed.startsWith('data:video/')) return true;
  const withoutQueryOrHash = trimmed.split('#')[0].split('?')[0];
  return /\.(mp4|m4v|webm|mov|3gp)$/i.test(withoutQueryOrHash);
}

export function getVideoPosterUrl(url?: string | null): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  const withoutQueryOrHash = trimmed.split('#')[0].split('?')[0];
  if (
    (withoutQueryOrHash.startsWith('/uploads/') || withoutQueryOrHash.startsWith('/api/images/')) &&
    /\.(mp4|m4v|webm|mov|3gp)$/i.test(withoutQueryOrHash)
  ) {
    return withoutQueryOrHash.replace(/\.(mp4|m4v|webm|mov|3gp)$/i, '.poster.jpg');
  }
  return undefined;
}

export function isImageUrl(url?: string | null): boolean {
  return Boolean(url) && !isVideoUrl(url);
}

export function getPrimaryProductImage(images?: string[], fallback?: string): string {
  if (!Array.isArray(images) || images.length === 0) {
    return fallback || '';
  }
  const firstPhoto = images.find((item) => item && !isVideoUrl(item));
  return firstPhoto || images[0] || fallback || '';
}

export function getSecondaryProductImage(images?: string[]): string | undefined {
  if (!Array.isArray(images) || images.length === 0) {
    return undefined;
  }
  const photos = images.filter((item) => item && !isVideoUrl(item));
  return photos.length > 1 ? photos[1] : photos[0];
}

export function isSafeMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
