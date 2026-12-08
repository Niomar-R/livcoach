import { TenantClient } from '@livcoach/api-client';

/**
 * Gedeelde client voor Trainer Web. De browser praat alleen met de eigen oorsprong (`<slug>.<domein>`); de
 * proxy in next.config.ts stuurt `/api/v1/...` door. Tokens staan in HttpOnly-cookies (D-129).
 */
export const client = new TenantClient({
  baseUrl: '',
  onSessionExpired: () => {
    if (typeof window === 'undefined') return;
    const path = window.location.pathname;
    // Op de openbare pagina's is een verlopen sessie normaal: niet opnieuw doorsturen (geen lus).
    if (
      path.startsWith('/login') ||
      path.startsWith('/forgot-password') ||
      path.startsWith('/reset-password') ||
      path.startsWith('/invitations')
    ) {
      return;
    }
    // Het leesbare CSRF-cookie bestaat alleen met een sessie: zonder cookie is er nooit ingelogd.
    const hadSession = /(?:^|;\s*)(?:__Host-)?lc_csrf=/u.test(document.cookie);
    const next = encodeURIComponent(path === '/' ? '/' : path);
    window.location.assign(
      hadSession ? `/login?reason=expired&next=${next}` : `/login?next=${next}`,
    );
  },
});

/**
 * Een ondertekende opslag-URL van de API. Verwijst die naar het pad `/storage/`, dan gaat het verkeer via de
 * eigen oorsprong (zie `app/storage/[...path]/route.ts`); een tenantsubdomein is anders een vreemde oorsprong.
 */
export function sameOriginStorageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.pathname.startsWith('/storage/')) {
      return `${window.location.origin}${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // geen absolute URL: ongewijzigd laten
  }
  return url;
}
