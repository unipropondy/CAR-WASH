import { useEffect, useState } from 'react';
import { Image, Platform } from 'react-native';

const KIOSK_IMAGE_CACHE_NAME = 'redbay-kiosk-images-v1';

// In-memory map: originalUrl -> local blob: URL (on web) or originalUrl (on native)
const memoryBlobUrlMap = new Map<string, string>();
const inflightMap = new Map<string, Promise<string | undefined>>();
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

function isCacheableHttpUrl(uri?: string | null): uri is string {
  if (!uri || typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  return trimmed.startsWith('http://') || trimmed.startsWith('https://');
}

/**
 * Synchronously return the cached blob URL (on web) if available, otherwise the original URI.
 */
export function getCachedImageUri(uri?: string | null): string | undefined {
  if (!uri) return undefined;
  return memoryBlobUrlMap.get(uri) || uri;
}

/**
 * Cache an image URL in the browser Cache API (persistent across reloads) + memory blob map,
 * or via Image.prefetch on native Android/iOS.
 */
export async function cacheImageUrl(uri?: string | null): Promise<string | undefined> {
  if (!isCacheableHttpUrl(uri)) return uri || undefined;

  const existing = memoryBlobUrlMap.get(uri);
  if (existing) return existing;

  const inflight = inflightMap.get(uri);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      if (Platform.OS !== 'web' || typeof window === 'undefined') {
        await Image.prefetch(uri).catch(() => false);
        memoryBlobUrlMap.set(uri, uri);
        return uri;
      }

      if ('caches' in window && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const cache = await window.caches.open(KIOSK_IMAGE_CACHE_NAME);
        let response = await cache.match(uri);

        if (!response) {
          const fetched = await fetch(uri, { mode: 'cors' });
          if (fetched.ok) {
            await cache.put(uri, fetched.clone());
            response = fetched;
          }
        }

        if (response) {
          const blob = await response.blob();
          if (blob && blob.size > 0) {
            const blobUrl = URL.createObjectURL(blob);
            memoryBlobUrlMap.set(uri, blobUrl);
            notifyListeners();
            return blobUrl;
          }
        }
      } else {
        await Image.prefetch(uri).catch(() => false);
        memoryBlobUrlMap.set(uri, uri);
      }
      return uri;
    } catch {
      return uri;
    } finally {
      inflightMap.delete(uri);
    }
  })();

  inflightMap.set(uri, promise);
  return promise;
}

/**
 * Preload a batch of image URLs in parallel (deduplicated).
 */
export async function preloadKioskImageUrls(uris: Array<string | null | undefined>): Promise<void> {
  const unique = Array.from(new Set(uris.filter((u): u is string => isCacheableHttpUrl(u))));
  if (unique.length === 0) return;
  await Promise.all(unique.map((u) => cacheImageUrl(u).catch(() => undefined)));
}

/**
 * Clear all cached Kiosk images (e.g. if an admin wants to force refresh).
 */
export async function clearKioskImageCache(): Promise<void> {
  if (Platform.OS === 'web' && typeof URL !== 'undefined') {
    memoryBlobUrlMap.forEach((val) => {
      if (val.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(val);
        } catch {}
      }
    });
  }
  memoryBlobUrlMap.clear();
  if (Platform.OS === 'web' && typeof window !== 'undefined' && 'caches' in window) {
    try {
      await window.caches.delete(KIOSK_IMAGE_CACHE_NAME);
    } catch {}
  }
  notifyListeners();
}

/**
 * React hook returning the instant cached image URI (blob: URL on web when cached)
 * and triggering background caching if not yet cached.
 */
export function useCachedImageUri(uri?: string | null): string | undefined {
  const [resolved, setResolved] = useState<string | undefined>(() => getCachedImageUri(uri));

  useEffect(() => {
    setResolved(getCachedImageUri(uri));
    if (!isCacheableHttpUrl(uri)) return;

    let active = true;
    const handleUpdate = () => {
      if (active) setResolved(getCachedImageUri(uri));
    };
    listeners.add(handleUpdate);

    if (!memoryBlobUrlMap.has(uri)) {
      cacheImageUrl(uri).then((cachedUri) => {
        if (active && cachedUri) setResolved(cachedUri);
      });
    }

    return () => {
      active = false;
      listeners.delete(handleUpdate);
    };
  }, [uri]);

  return resolved;
}
