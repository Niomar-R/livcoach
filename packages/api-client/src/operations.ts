/**
 * Alle API-operaties die deze client aanroept, als `METHODE /pad` met `{param}`-notatie zoals in de
 * OpenAPI-specificatie (met prefix `/api/v1`). De integratietest van de API controleert dat deze lijst
 * en de specificatie overeenkomen, zodat de client niet ongemerkt van de API afwijkt.
 */
export const API_OPERATIONS = [
  'POST /api/v1/platform/auth/login',
  'POST /api/v1/platform/auth/refresh',
  'POST /api/v1/platform/auth/logout',
  'GET /api/v1/platform/auth/me',
  'GET /api/v1/platform/dashboard',
  'GET /api/v1/platform/tenants',
  'POST /api/v1/platform/tenants',
  'GET /api/v1/platform/tenants/{tenantId}',
  'POST /api/v1/platform/tenants/{tenantId}/activate',
  'POST /api/v1/platform/tenants/{tenantId}/block',
  'POST /api/v1/platform/tenants/{tenantId}/close',
  'PUT /api/v1/platform/tenants/{tenantId}/branding',
  'POST /api/v1/platform/branding/preview',
  'POST /api/v1/platform/tenants/{tenantId}/logo/uploads',
  'POST /api/v1/platform/tenants/{tenantId}/logo/uploads/{fileId}/complete',
  'GET /api/v1/platform/tenants/{tenantId}/logo/uploads/{fileId}',
  'PUT /api/v1/platform/tenants/{tenantId}/logo',
  'DELETE /api/v1/platform/tenants/{tenantId}/logo',
  'PUT /api/v1/platform/tenants/{tenantId}/subscription',
  'PUT /api/v1/platform/tenants/{tenantId}/entitlements',
  'GET /api/v1/platform/subscription-plans',
  'POST /api/v1/platform/subscription-plans',
  'PATCH /api/v1/platform/subscription-plans/{id}',
  'GET /api/v1/platform/tenants/{tenantId}/users',
  'POST /api/v1/platform/tenants/{tenantId}/users/{userId}/block',
  'POST /api/v1/platform/tenants/{tenantId}/users/{userId}/unblock',
  'POST /api/v1/platform/tenants/{tenantId}/users/{userId}/password-reset',
  'GET /api/v1/platform/audit-logs',
  'GET /api/v1/platform/security-events',
] as const;
