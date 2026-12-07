/**
 * De rechten van P1 en P2.1 (IDENTITY_ACCESS.md §7.3), vorm `module.onderwerp.actie`. De bron van waarheid is de
 * tabel `permissions` (vaste lijst via migraties); deze constanten maken typefouten in
 * `@RequiresPermission` onmogelijk en een test controleert dat beide lijsten gelijk zijn.
 * Latere fases voegen hier hun rechten toe, samen met een migratie.
 */
export const PERMISSIONS = {
  tenantsModulesManage: 'tenants.modules.manage',
  identityInvitationsRead: 'identity.invitations.read',
  identityInvitationsManage: 'identity.invitations.manage',
  identityUsersRead: 'identity.users.read',
  identityRolesAssign: 'identity.roles.assign',
  identitySessionsRevoke: 'identity.sessions.revoke',
  auditLogsRead: 'audit.logs.read',
  filesFilesUpload: 'files.files.upload',
  filesFilesRead: 'files.files.read',
  filesFilesReadAll: 'files.files.read_all',
  filesGrantsManage: 'files.grants.manage',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
