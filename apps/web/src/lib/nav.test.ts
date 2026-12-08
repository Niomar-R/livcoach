import { describe, expect, it } from 'vitest';
import { accessForPath, isStaff, visibleNav } from './nav';

const modules = (crm: boolean, scheduling: boolean) => [
  { key: 'crm' as const, enabled: crm },
  { key: 'scheduling' as const, enabled: scheduling },
];
const trainer = ['crm.clients.read', 'crm.packages.read', 'scheduling.appointments.read'];

describe('visibleNav (D-127)', () => {
  it('toont alles als modules aan staan en de rechten er zijn', () => {
    expect(
      visibleNav({ modules: modules(true, true), permissions: trainer }).map((i) => i.label),
    ).toEqual(['Dashboard', 'Klanten', 'Pakketten', 'Planning', 'Instellingen']);
  });

  it('laat items van een uitgeschakelde module verdwijnen en schuift de rest op', () => {
    const labels = visibleNav({ modules: modules(true, false), permissions: trainer }).map(
      (i) => i.label,
    );
    expect(labels).toEqual(['Dashboard', 'Klanten', 'Pakketten', 'Instellingen']);
  });

  it('verbergt wat het recht niet toestaat', () => {
    const labels = visibleNav({
      modules: modules(true, true),
      permissions: ['crm.clients.read'],
    }).map((i) => i.label);
    expect(labels).toEqual(['Dashboard', 'Klanten', 'Instellingen']);
  });
});

describe('accessForPath', () => {
  it('weigert een directe URL van een uitgeschakelde module', () => {
    const input = { modules: modules(true, false), permissions: trainer };
    expect(accessForPath('/planning', input).kind).toBe('module_disabled');
    expect(accessForPath('/klanten/abc', input).kind).toBe('ok');
    expect(accessForPath('/', input).kind).toBe('ok');
  });

  it('weigert zonder recht', () => {
    const input = { modules: modules(true, true), permissions: ['crm.clients.read'] };
    expect(accessForPath('/pakketten', input).kind).toBe('permission_denied');
  });
});

describe('isStaff', () => {
  it('herkent een klantaccount aan alleen klantrechten', () => {
    expect(isStaff(['crm.self.read', 'scheduling.self.appointments'])).toBe(false);
    expect(isStaff([])).toBe(false);
    expect(isStaff(trainer)).toBe(true);
  });
});
