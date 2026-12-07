import { PlatformClient } from '@livcoach/api-client';

/**
 * Gedeelde client voor de Control Plane. De browser praat alleen met de eigen oorsprong (de proxy in
 * next.config.ts stuurt `/api/v1/platform/*` door); tokens staan in HttpOnly-cookies.
 */
export const client = new PlatformClient({
  baseUrl: '',
  onSessionExpired: () => {
    // Op de loginpagina zelf is een verlopen sessie normaal: niet opnieuw doorsturen (geen lus).
    if (typeof window === 'undefined' || window.location.pathname.startsWith('/login')) return;
    window.location.assign('/login?reason=expired');
  },
});
