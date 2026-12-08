import type { ModuleKey, TenantModuleStatus } from '@livcoach/api-client';

/**
 * Navigatie uit dezelfde gegevens als de guards (D-127): de effectieve modules van `GET /tenant/modules` en de
 * eigen rechten van `GET /tenant/access`. Dit is weergave; de API beslist altijd (ontwikkelregel 5).
 */
export interface NavItem {
  href: string;
  label: string;
  /** Module die aan moet staan; geen waarde = altijd beschikbaar. */
  module?: ModuleKey;
  /** Recht dat nodig is om het onderdeel te gebruiken; geen waarde = elk personeelslid. */
  permission?: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Dashboard' },
  { href: '/klanten', label: 'Klanten', module: 'crm', permission: 'crm.clients.read' },
  { href: '/pakketten', label: 'Pakketten', module: 'crm', permission: 'crm.packages.read' },
  {
    href: '/planning',
    label: 'Planning',
    module: 'scheduling',
    permission: 'scheduling.appointments.read',
  },
  { href: '/instellingen', label: 'Instellingen' },
];

export type Access =
  { kind: 'ok' } | { kind: 'module_disabled' | 'permission_denied'; item: NavItem };

export interface AccessInput {
  modules: readonly Pick<TenantModuleStatus, 'key' | 'enabled'>[];
  permissions: readonly string[];
}

function moduleEnabled(input: AccessInput, key: ModuleKey): boolean {
  return input.modules.some((m) => m.key === key && m.enabled);
}

export function evaluate(item: NavItem, input: AccessInput): Access {
  if (item.module && !moduleEnabled(input, item.module)) return { kind: 'module_disabled', item };
  if (item.permission && !input.permissions.includes(item.permission)) {
    return { kind: 'permission_denied', item };
  }
  return { kind: 'ok' };
}

/** Menu-items die de gebruiker mag zien: uitgeschakelde modules verdwijnen en de rest schuift op. */
export function visibleNav(input: AccessInput): NavItem[] {
  return NAV_ITEMS.filter((item) => evaluate(item, input).kind === 'ok');
}

/** Hoort een pad bij een onderdeel dat de gebruiker niet mag openen? De langste overeenkomst wint. */
export function accessForPath(pathname: string, input: AccessInput): Access {
  const match = [...NAV_ITEMS]
    .filter((item) => item.href !== '/')
    .find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  return match ? evaluate(match, input) : { kind: 'ok' };
}

/** Een personeelslid heeft minstens één recht dat geen klantrecht (`.self.`) is; een klant niet. */
export function isStaff(permissions: readonly string[]): boolean {
  return permissions.some((code) => !code.includes('.self.'));
}

export function can(permissions: readonly string[], code: string): boolean {
  return permissions.includes(code);
}
