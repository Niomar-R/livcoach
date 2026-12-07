const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Een tenant-id is altijd een UUID. Voorkomt dat een lege of vreemde waarde als context wordt gezet. */
export function assertTenantId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new TypeError('tenantId must be a UUID');
  }
}
