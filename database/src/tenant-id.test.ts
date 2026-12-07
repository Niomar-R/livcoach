import { describe, expect, it } from 'vitest';
import { assertTenantId } from './tenant-id.js';

describe('assertTenantId', () => {
  it('accepteert een UUID', () => {
    expect(() => assertTenantId('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')).not.toThrow();
  });
  it.each(['', ' ', 'abc', "x'; DROP TABLE tenants;--", null, undefined, 42])(
    'weigert %j',
    (value) => {
      expect(() => assertTenantId(value)).toThrow(TypeError);
    },
  );
});
