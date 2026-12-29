/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const SLUG_MIN_LENGTH = 2;
export const SLUG_MAX_LENGTH = 60;
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const RESERVED_SLUGS = new Set([
  'api',
  'call',
  'settings',
  'help',
  'login',
  'signin',
  'signup',
  'sign-in',
  'sign-up',
  'admin',
  'assets',
  'static',
  'robots',
  'my-robots',
  'new-robot',
  'test-call',
  'public',
]);

/**
 * Turn a company/robot name into a clean URL slug:
 * lowercase letters, numbers, and single hyphens only.
 */
export function slugifyCompanyName(rawName: string): string {
  const base = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, '');

  if (base.length < SLUG_MIN_LENGTH) {
    return 'assistant';
  }
  if (RESERVED_SLUGS.has(base)) {
    return `${base}-call`;
  }
  return base;
}

/**
 * Clean user input as they type into the slug field.
 */
export function sanitizeSlugInput(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, SLUG_MAX_LENGTH);
}

export function validateSlug(slug: string): string | null {
  const cleaned = slug.trim();
  if (!cleaned) {
    return 'Please enter a link name.';
  }
  if (cleaned.length < SLUG_MIN_LENGTH) {
    return `Link name must be at least ${SLUG_MIN_LENGTH} characters.`;
  }
  if (cleaned.length > SLUG_MAX_LENGTH) {
    return `Link name must be ${SLUG_MAX_LENGTH} characters or fewer.`;
  }
  if (!SLUG_PATTERN.test(cleaned)) {
    return 'Use lowercase letters, numbers, and hyphens only (no leading or trailing hyphen).';
  }
  if (RESERVED_SLUGS.has(cleaned)) {
    return 'This link name is reserved. Please choose another.';
  }
  return null;
}

export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && validateSlug(value) === null;
}

/**
 * Returns true if the URL belongs to an AI Studio preview/dev host or localhost.
 * We never embed preview addresses into public QR codes or shared links.
 */
export function isPreviewOrigin(origin: string): boolean {
  if (!origin) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('ais-dev-') ||
      host.startsWith('ais-pre-') ||
      host === 'aistudio.google.com' ||
      host.endsWith('.aistudio.google.com')
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Determine the app's published public base URL without ever falling back to
 * an AI Studio preview address. Returns null if the app is not published yet.
 */
export function resolvePublicBaseUrl(
  windowOrigin: string,
  serverConfiguredUrl?: string | null,
): string | null {
  if (windowOrigin && !isPreviewOrigin(windowOrigin)) {
    return windowOrigin.replace(/\/+$/, '');
  }
  if (serverConfiguredUrl && !isPreviewOrigin(serverConfiguredUrl)) {
    return serverConfiguredUrl.replace(/\/+$/, '');
  }
  return null;
}

export function parseCallSlugFromPath(pathname: string): string | null {
  const match = /^\/call\/([^/]+)\/?$/i.exec(pathname);
  if (!match) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(match[1]).toLowerCase();
    return SLUG_PATTERN.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}
