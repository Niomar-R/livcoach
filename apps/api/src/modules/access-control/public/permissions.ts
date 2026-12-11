/**
 * De rechten van P1, P2.1, P2.2, P2.3, P2.5 en P3.1 (IDENTITY_ACCESS.md §7.3), vorm `module.onderwerp.actie`. De bron van waarheid is de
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
  crmClientsRead: 'crm.clients.read',
  crmClientsWrite: 'crm.clients.write',
  crmClientsInvite: 'crm.clients.invite',
  crmGoalsRead: 'crm.goals.read',
  crmGoalsWrite: 'crm.goals.write',
  crmPreferencesRead: 'crm.preferences.read',
  crmPreferencesWrite: 'crm.preferences.write',
  crmNotesRead: 'crm.notes.read',
  crmNotesWrite: 'crm.notes.write',
  crmIntakesRead: 'crm.intakes.read',
  crmIntakesWrite: 'crm.intakes.write',
  crmDocumentsRead: 'crm.documents.read',
  crmDocumentsWrite: 'crm.documents.write',
  crmConsentsRead: 'crm.consents.read',
  crmConsentsWrite: 'crm.consents.write',
  crmSelfRead: 'crm.self.read',
  crmSelfIntake: 'crm.self.intake',
  crmSelfDocuments: 'crm.self.documents',
  crmSelfConsents: 'crm.self.consents',
  crmPackagesRead: 'crm.packages.read',
  crmPackagesWrite: 'crm.packages.write',
  crmSelfPackages: 'crm.self.packages',
  schedulingAppointmentsRead: 'scheduling.appointments.read',
  schedulingAppointmentsWrite: 'scheduling.appointments.write',
  schedulingSelfAppointments: 'scheduling.self.appointments',
  privacyExportRequest: 'privacy.export.request',
  privacyDeletionRequest: 'privacy.deletion.request',
  trainingExercisesRead: 'training.exercises.read',
  trainingExercisesWrite: 'training.exercises.write',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
