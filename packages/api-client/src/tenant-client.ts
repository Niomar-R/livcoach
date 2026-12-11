import { CookieTransport, enc, type ClientOptions } from './transport.js';
import type {
  AcceptInvitationInput,
  AnswerValue,
  Appointment,
  ClientDetail,
  ClientDocument,
  ClientInvitation,
  ClientPackage,
  ClientSummary,
  CoachNote,
  Consent,
  ConsentDefinition,
  CreateAppointmentInput,
  CreateExerciseInput,
  CreateClientInput,
  CreateDocumentInput,
  CreatePackageInput,
  DeletionJob,
  DocumentUpload,
  DownloadUrl,
  ExportJob,
  Goal,
  IntakeDetail,
  IntakeForm,
  IntakeFormSummary,
  IntakeSummary,
  InvitationPreview,
  LinkPackageInput,
  ExerciseAlternative,
  ExerciseAlternativeInput,
  ExerciseDetail,
  ExerciseMedia,
  ExerciseMediaUpload,
  Exercise,
  ListAppointmentsQuery,
  ListExercisesQuery,
  RegisterExerciseMediaInput,
  ListClientsQuery,
  ListPrivacyJobsQuery,
  ListUsersQuery,
  OwnAccess,
  OwnSession,
  Preference,
  ProfileInput,
  ClientProfile,
  ServicePackage,
  StaffInvitation,
  StaffRoleKey,
  StaffUser,
  StatusChange,
  TenantBrandingResult,
  TenantLoginResult,
  TenantLookup,
  TenantMe,
  TenantModuleStatus,
  TrainingClassification,
  UpdateAppointmentInput,
  UpdateExerciseInput,
  UpdateExerciseMediaInput,
  UpdateClientInput,
  UpdateClientPackageInput,
  UpdateGoalInput,
  UpdatePackageInput,
  ClientStatus,
} from './tenant-types.js';
import type { FileStatusResult, ModuleKey, Page, PageQuery } from './types.js';

export type TenantClientOptions = ClientOptions;

const TENANT_PROFILE = {
  csrfCookies: ['__Host-lc_csrf', 'lc_csrf'],
  refreshPath: '/api/v1/auth/refresh',
  lastRefreshKey: 'lc.tenant.lastRefresh',
  lockName: 'lc-tenant-refresh',
};

const idem = (key: string | undefined): Record<string, string> | undefined =>
  key ? { 'Idempotency-Key': key } : undefined;

/**
 * Typed client voor Trainer Web (cookiemodus, D-129): dezelfde oorsprong, tokens in HttpOnly-cookies,
 * CSRF-token op wijzigende verzoeken en één geserialiseerde verversing (zie `CookieTransport`).
 * Alle logica zit in de API; deze client kent alleen paden, methoden en vormen.
 */
export class TenantClient extends CookieTransport {
  constructor(options: TenantClientOptions = {}) {
    super(options, TENANT_PROFILE);
  }

  // --- onderneming en inloggen ---------------------------------------------------------------

  /** Opzoeken van de onderneming (alleen actieve) op slug, vóór het inloggen. */
  lookupTenant(slug: string): Promise<TenantLookup> {
    return this.request('POST', '/api/v1/auth/tenant-lookup', {
      body: { slug },
      retry: false,
    });
  }

  async login(input: {
    tenantId: string;
    email: string;
    password: string;
  }): Promise<TenantLoginResult> {
    const result = await this.request<TenantLoginResult>('POST', '/api/v1/auth/login', {
      body: input,
      retry: false,
    });
    this.markRefreshed(this.now());
    return result;
  }

  async logout(): Promise<void> {
    await this.request<void>('POST', '/api/v1/auth/logout', { body: {}, retry: false });
    this.markRefreshed(0);
  }

  me(): Promise<TenantMe> {
    return this.request('GET', '/api/v1/auth/me');
  }

  /** De eigen rechten (voor navigatie; de beslissing blijft bij de API, D-127). */
  access(): Promise<OwnAccess> {
    return this.request('GET', '/api/v1/tenant/access');
  }

  modules(): Promise<{ modules: TenantModuleStatus[] }> {
    return this.request('GET', '/api/v1/tenant/modules');
  }

  setModule(key: ModuleKey, enabled: boolean): Promise<TenantModuleStatus> {
    return this.request('PUT', `/api/v1/tenant/modules/${enc(key)}`, { body: { enabled } });
  }

  branding(): Promise<TenantBrandingResult> {
    return this.request('GET', '/api/v1/tenant/branding');
  }

  // --- eigen account -------------------------------------------------------------------------

  sessions(): Promise<OwnSession[]> {
    return this.request('GET', '/api/v1/auth/sessions');
  }

  revokeSession(sessionId: string): Promise<void> {
    return this.request('DELETE', `/api/v1/auth/sessions/${enc(sessionId)}`);
  }

  /** Trekt alle sessies in; daarna opnieuw inloggen. */
  changePassword(input: { currentPassword: string; newPassword: string }): Promise<void> {
    return this.request('POST', '/api/v1/auth/password/change', { body: input });
  }

  requestPasswordReset(input: {
    tenantId: string;
    email: string;
  }): Promise<{ status: 'accepted' }> {
    return this.request('POST', '/api/v1/auth/password-reset/request', {
      body: input,
      retry: false,
    });
  }

  confirmPasswordReset(input: { token: string; password: string }): Promise<void> {
    return this.request('POST', '/api/v1/auth/password-reset/confirm', {
      body: input,
      retry: false,
    });
  }

  invitation(token: string): Promise<InvitationPreview> {
    return this.request('GET', `/api/v1/auth/invitations/${enc(token)}`, { retry: false });
  }

  acceptInvitation(input: AcceptInvitationInput): Promise<{ tenantId: string }> {
    return this.request('POST', '/api/v1/auth/invitations/accept', { body: input, retry: false });
  }

  // --- personeel -----------------------------------------------------------------------------

  listStaffInvitations(
    query: PageQuery & { status?: StaffInvitation['status'] } = {},
  ): Promise<Page<StaffInvitation>> {
    return this.request('GET', '/api/v1/tenant/invitations', { query: { ...query } });
  }

  inviteStaff(
    input: { email: string; roleKey: StaffRoleKey },
    idempotencyKey?: string,
  ): Promise<StaffInvitation> {
    return this.request('POST', '/api/v1/tenant/invitations', {
      body: input,
      ...withIdem(idempotencyKey),
    });
  }

  resendStaffInvitation(id: string): Promise<StaffInvitation> {
    return this.request('POST', `/api/v1/tenant/invitations/${enc(id)}/resend`, { body: {} });
  }

  revokeStaffInvitation(id: string): Promise<void> {
    return this.request('DELETE', `/api/v1/tenant/invitations/${enc(id)}`);
  }

  listUsers(query: ListUsersQuery = {}): Promise<Page<StaffUser>> {
    return this.request('GET', '/api/v1/tenant/users', { query: { ...query } });
  }

  setUserRoles(userId: string, roleKeys: StaffRoleKey[]): Promise<StaffUser> {
    return this.request('PUT', `/api/v1/tenant/users/${enc(userId)}/roles`, {
      body: { roleKeys },
    });
  }

  revokeUserSessions(userId: string): Promise<{ revoked: number }> {
    return this.request('DELETE', `/api/v1/tenant/users/${enc(userId)}/sessions`);
  }

  // --- klanten -------------------------------------------------------------------------------

  listClients(query: ListClientsQuery = {}): Promise<Page<ClientSummary>> {
    return this.request('GET', '/api/v1/crm/clients', { query: { ...query } });
  }

  createClient(input: CreateClientInput, idempotencyKey?: string): Promise<ClientDetail> {
    return this.request('POST', '/api/v1/crm/clients', {
      body: input,
      ...withIdem(idempotencyKey),
    });
  }

  getClient(clientId: string): Promise<ClientDetail> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}`);
  }

  updateClient(clientId: string, input: UpdateClientInput): Promise<ClientSummary> {
    return this.request('PATCH', `/api/v1/crm/clients/${enc(clientId)}`, { body: input });
  }

  setClientStatus(clientId: string, status: ClientStatus): Promise<ClientSummary> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/status`, {
      body: { status },
    });
  }

  clientStatusHistory(clientId: string): Promise<StatusChange[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/status-history`);
  }

  archiveClient(clientId: string): Promise<ClientSummary> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/archive`, { body: {} });
  }

  restoreClient(clientId: string): Promise<ClientSummary> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/restore`, { body: {} });
  }

  saveProfile(clientId: string, input: ProfileInput): Promise<ClientProfile> {
    return this.request('PUT', `/api/v1/crm/clients/${enc(clientId)}/profile`, { body: input });
  }

  // doelen
  listGoals(clientId: string, includeArchived = false): Promise<Goal[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/goals`, {
      query: { includeArchived: includeArchived || undefined },
    });
  }

  createGoal(clientId: string, input: { description: string; targetDate?: string }): Promise<Goal> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/goals`, { body: input });
  }

  updateGoal(clientId: string, goalId: string, input: UpdateGoalInput): Promise<Goal> {
    return this.request('PATCH', `/api/v1/crm/clients/${enc(clientId)}/goals/${enc(goalId)}`, {
      body: input,
    });
  }

  // voorkeuren
  listPreferences(clientId: string): Promise<Preference[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/preferences`);
  }

  setPreference(clientId: string, key: string, value: string): Promise<Preference> {
    return this.request('PUT', `/api/v1/crm/clients/${enc(clientId)}/preferences/${enc(key)}`, {
      body: { value },
    });
  }

  removePreference(clientId: string, key: string): Promise<void> {
    return this.request('DELETE', `/api/v1/crm/clients/${enc(clientId)}/preferences/${enc(key)}`);
  }

  // coachnotities
  listNotes(clientId: string, includeArchived = false): Promise<CoachNote[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/notes`, {
      query: { includeArchived: includeArchived || undefined },
    });
  }

  createNote(clientId: string, body: string): Promise<CoachNote> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/notes`, { body: { body } });
  }

  updateNote(
    clientId: string,
    noteId: string,
    input: { body?: string; archived?: boolean },
  ): Promise<CoachNote> {
    return this.request('PATCH', `/api/v1/crm/clients/${enc(clientId)}/notes/${enc(noteId)}`, {
      body: input,
    });
  }

  // intake
  listIntakeForms(): Promise<IntakeFormSummary[]> {
    return this.request('GET', '/api/v1/crm/intake-forms');
  }

  getIntakeForm(formId: string): Promise<IntakeForm> {
    return this.request('GET', `/api/v1/crm/intake-forms/${enc(formId)}`);
  }

  listIntakes(clientId: string): Promise<IntakeSummary[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/intakes`);
  }

  startIntake(clientId: string, formVersionId: string): Promise<IntakeSummary> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/intakes`, {
      body: { formVersionId },
    });
  }

  getIntake(clientId: string, intakeId: string): Promise<IntakeDetail> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/intakes/${enc(intakeId)}`);
  }

  saveIntakeAnswers(
    clientId: string,
    intakeId: string,
    answers: { questionKey: string; value: AnswerValue }[],
  ): Promise<IntakeDetail> {
    return this.request(
      'PUT',
      `/api/v1/crm/clients/${enc(clientId)}/intakes/${enc(intakeId)}/answers`,
      { body: { answers } },
    );
  }

  submitIntake(clientId: string, intakeId: string): Promise<IntakeSummary> {
    return this.request(
      'POST',
      `/api/v1/crm/clients/${enc(clientId)}/intakes/${enc(intakeId)}/submit`,
      { body: {} },
    );
  }

  completeIntake(clientId: string, intakeId: string): Promise<IntakeSummary> {
    return this.request(
      'POST',
      `/api/v1/crm/clients/${enc(clientId)}/intakes/${enc(intakeId)}/complete`,
      { body: {} },
    );
  }

  // documenten
  listDocuments(clientId: string, includeArchived = false): Promise<ClientDocument[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/documents`, {
      query: { includeArchived: includeArchived || undefined },
    });
  }

  createDocument(clientId: string, input: CreateDocumentInput): Promise<DocumentUpload> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/documents`, { body: input });
  }

  /** Meldt de upload als voltooid; de scan loopt asynchroon, zie `listDocuments`. */
  completeDocument(clientId: string, documentId: string): Promise<FileStatusResult> {
    return this.request(
      'POST',
      `/api/v1/crm/clients/${enc(clientId)}/documents/${enc(documentId)}/complete`,
      { body: {} },
    );
  }

  updateDocument(
    clientId: string,
    documentId: string,
    input: { title?: string; visibleToClient?: boolean; archived?: boolean },
  ): Promise<ClientDocument> {
    return this.request(
      'PATCH',
      `/api/v1/crm/clients/${enc(clientId)}/documents/${enc(documentId)}`,
      { body: input },
    );
  }

  documentDownloadUrl(clientId: string, documentId: string): Promise<DownloadUrl> {
    return this.request(
      'POST',
      `/api/v1/crm/clients/${enc(clientId)}/documents/${enc(documentId)}/download-url`,
      { body: {} },
    );
  }

  // toestemmingen
  consentDefinitions(): Promise<ConsentDefinition[]> {
    return this.request('GET', '/api/v1/crm/consent-definitions');
  }

  listConsents(clientId: string): Promise<Consent[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/consents`);
  }

  recordConsent(clientId: string, input: { type: string; version: string }): Promise<Consent> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/consents`, { body: input });
  }

  withdrawConsent(clientId: string, consentId: string): Promise<Consent> {
    return this.request(
      'POST',
      `/api/v1/crm/clients/${enc(clientId)}/consents/${enc(consentId)}/withdraw`,
      { body: {} },
    );
  }

  // klantuitnodiging
  listClientInvitations(clientId: string): Promise<ClientInvitation[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/invitations`);
  }

  inviteClient(clientId: string, idempotencyKey?: string): Promise<ClientInvitation> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/invitations`, {
      body: {},
      ...withIdem(idempotencyKey),
    });
  }

  resendClientInvitation(clientId: string, invitationId: string): Promise<ClientInvitation> {
    return this.request(
      'POST',
      `/api/v1/crm/clients/${enc(clientId)}/invitations/${enc(invitationId)}/resend`,
      { body: {} },
    );
  }

  revokeClientInvitation(clientId: string, invitationId: string): Promise<void> {
    return this.request(
      'DELETE',
      `/api/v1/crm/clients/${enc(clientId)}/invitations/${enc(invitationId)}`,
    );
  }

  // --- pakketten -----------------------------------------------------------------------------

  listPackages(query: PageQuery & { archived?: boolean } = {}): Promise<Page<ServicePackage>> {
    return this.request('GET', '/api/v1/crm/packages', { query: { ...query } });
  }

  createPackage(input: CreatePackageInput, idempotencyKey?: string): Promise<ServicePackage> {
    return this.request('POST', '/api/v1/crm/packages', {
      body: input,
      ...withIdem(idempotencyKey),
    });
  }

  updatePackage(packageId: string, input: UpdatePackageInput): Promise<ServicePackage> {
    return this.request('PATCH', `/api/v1/crm/packages/${enc(packageId)}`, { body: input });
  }

  listClientPackages(clientId: string): Promise<ClientPackage[]> {
    return this.request('GET', `/api/v1/crm/clients/${enc(clientId)}/packages`);
  }

  linkPackage(
    clientId: string,
    input: LinkPackageInput,
    idempotencyKey?: string,
  ): Promise<ClientPackage> {
    return this.request('POST', `/api/v1/crm/clients/${enc(clientId)}/packages`, {
      body: input,
      ...withIdem(idempotencyKey),
    });
  }

  updateClientPackage(
    clientId: string,
    clientPackageId: string,
    input: UpdateClientPackageInput,
  ): Promise<ClientPackage> {
    return this.request(
      'PATCH',
      `/api/v1/crm/clients/${enc(clientId)}/packages/${enc(clientPackageId)}`,
      { body: input },
    );
  }

  // --- planning ------------------------------------------------------------------------------

  listAppointments(query: ListAppointmentsQuery = {}): Promise<Page<Appointment>> {
    return this.request('GET', '/api/v1/scheduling/appointments', { query: { ...query } });
  }

  createAppointment(input: CreateAppointmentInput, idempotencyKey?: string): Promise<Appointment> {
    return this.request('POST', '/api/v1/scheduling/appointments', {
      body: input,
      ...withIdem(idempotencyKey),
    });
  }

  getAppointment(id: string): Promise<Appointment> {
    return this.request('GET', `/api/v1/scheduling/appointments/${enc(id)}`);
  }

  updateAppointment(id: string, input: UpdateAppointmentInput): Promise<Appointment> {
    return this.request('PATCH', `/api/v1/scheduling/appointments/${enc(id)}`, { body: input });
  }

  cancelAppointment(id: string): Promise<Appointment> {
    return this.request('POST', `/api/v1/scheduling/appointments/${enc(id)}/cancel`, { body: {} });
  }

  completeAppointment(id: string): Promise<Appointment> {
    return this.request('POST', `/api/v1/scheduling/appointments/${enc(id)}/complete`, {
      body: {},
    });
  }

  // --- training: oefeningendatabase (P3.1) ----------------------------------------------------

  /** Toegestane codes voor spiergroep en materiaal, mediagrenzen en limieten (D-139, D-140). */
  trainingClassification(): Promise<TrainingClassification> {
    return this.request('GET', '/api/v1/training/classification');
  }

  listExercises(query: ListExercisesQuery = {}): Promise<Page<Exercise>> {
    return this.request('GET', '/api/v1/training/exercises', { query: { ...query } });
  }

  createExercise(input: CreateExerciseInput, idempotencyKey?: string): Promise<ExerciseDetail> {
    return this.request('POST', '/api/v1/training/exercises', {
      body: input,
      ...withIdem(idempotencyKey),
    });
  }

  getExercise(exerciseId: string): Promise<ExerciseDetail> {
    return this.request('GET', `/api/v1/training/exercises/${enc(exerciseId)}`);
  }

  updateExercise(exerciseId: string, input: UpdateExerciseInput): Promise<ExerciseDetail> {
    return this.request('PATCH', `/api/v1/training/exercises/${enc(exerciseId)}`, { body: input });
  }

  archiveExercise(exerciseId: string): Promise<ExerciseDetail> {
    return this.request('POST', `/api/v1/training/exercises/${enc(exerciseId)}/archive`, {
      body: {},
    });
  }

  restoreExercise(exerciseId: string): Promise<ExerciseDetail> {
    return this.request('POST', `/api/v1/training/exercises/${enc(exerciseId)}/restore`, {
      body: {},
    });
  }

  listExerciseAlternatives(exerciseId: string): Promise<{ items: ExerciseAlternative[] }> {
    return this.request('GET', `/api/v1/training/exercises/${enc(exerciseId)}/alternatives`);
  }

  /** Vervangt de lijst (hoogstens 10; de volgorde is de positie). */
  replaceExerciseAlternatives(
    exerciseId: string,
    items: ExerciseAlternativeInput[],
  ): Promise<{ items: ExerciseAlternative[] }> {
    return this.request('PUT', `/api/v1/training/exercises/${enc(exerciseId)}/alternatives`, {
      body: { items },
    });
  }

  /** Registreert een mediabestand en geeft de upload-URL; daarna `completeExerciseMedia`. */
  registerExerciseMedia(
    exerciseId: string,
    input: RegisterExerciseMediaInput,
    idempotencyKey?: string,
  ): Promise<ExerciseMediaUpload> {
    return this.request('POST', `/api/v1/training/exercises/${enc(exerciseId)}/media`, {
      body: input,
      ...withIdem(idempotencyKey),
    });
  }

  completeExerciseMedia(exerciseId: string, mediaId: string): Promise<ExerciseMedia> {
    return this.request(
      'POST',
      `/api/v1/training/exercises/${enc(exerciseId)}/media/${enc(mediaId)}/complete`,
      { body: {} },
    );
  }

  updateExerciseMedia(
    exerciseId: string,
    mediaId: string,
    input: UpdateExerciseMediaInput,
  ): Promise<ExerciseMedia> {
    return this.request(
      'PATCH',
      `/api/v1/training/exercises/${enc(exerciseId)}/media/${enc(mediaId)}`,
      { body: input },
    );
  }

  deleteExerciseMedia(exerciseId: string, mediaId: string): Promise<void> {
    return this.request(
      'DELETE',
      `/api/v1/training/exercises/${enc(exerciseId)}/media/${enc(mediaId)}`,
    );
  }

  /** Ondertekende GET van minuten; 409 `file_not_available` zolang het bestand niet `available` is. */
  exerciseMediaDownloadUrl(exerciseId: string, mediaId: string): Promise<DownloadUrl> {
    return this.request(
      'POST',
      `/api/v1/training/exercises/${enc(exerciseId)}/media/${enc(mediaId)}/download-url`,
      { body: {} },
    );
  }

  // --- privacy (P2.5): export en verwijdering van klantgegevens -------------------------------

  requestClientExport(clientId: string, idempotencyKey?: string): Promise<ExportJob> {
    return this.request('POST', `/api/v1/privacy/clients/${enc(clientId)}/exports`, {
      body: {},
      ...withIdem(idempotencyKey),
    });
  }

  listClientExports(query: ListPrivacyJobsQuery = {}): Promise<Page<ExportJob>> {
    return this.request('GET', '/api/v1/privacy/exports', { query: { ...query } });
  }

  getClientExport(exportId: string): Promise<ExportJob> {
    return this.request('GET', `/api/v1/privacy/exports/${enc(exportId)}`);
  }

  /** Ondertekende GET (60 s) voor een klare export; elke uitgifte komt in de auditlog. */
  clientExportDownloadUrl(exportId: string): Promise<DownloadUrl> {
    return this.request('POST', `/api/v1/privacy/exports/${enc(exportId)}/download-url`, {
      body: {},
    });
  }

  /** Plant een verwijdering (klant moet gearchiveerd zijn; `confirmName` is de volledige naam). */
  requestClientDeletion(
    clientId: string,
    confirmName: string,
    idempotencyKey?: string,
  ): Promise<DeletionJob> {
    return this.request('POST', `/api/v1/privacy/clients/${enc(clientId)}/deletions`, {
      body: { confirmName },
      ...withIdem(idempotencyKey),
    });
  }

  listClientDeletions(query: ListPrivacyJobsQuery = {}): Promise<Page<DeletionJob>> {
    return this.request('GET', '/api/v1/privacy/deletions', { query: { ...query } });
  }

  getClientDeletion(deletionId: string): Promise<DeletionJob> {
    return this.request('GET', `/api/v1/privacy/deletions/${enc(deletionId)}`);
  }

  cancelClientDeletion(deletionId: string, idempotencyKey?: string): Promise<DeletionJob> {
    return this.request('POST', `/api/v1/privacy/deletions/${enc(deletionId)}/cancel`, {
      body: {},
      ...withIdem(idempotencyKey),
    });
  }
}

function withIdem(key: string | undefined): { headers: Record<string, string> } | object {
  const headers = idem(key);
  return headers ? { headers } : {};
}
