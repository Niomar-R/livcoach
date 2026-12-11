import type { Branding, ModuleKey, UploadTarget } from './types.js';

/**
 * Typen van de tenant-API (Trainer Web; `/api/v1/auth`, `/tenant`, `/crm`, `/scheduling`). Handmatig
 * onderhouden en consistent met de OpenAPI-specificatie; `TENANT_API_OPERATIONS` wordt door de
 * integratietest van de API tegen die specificatie gecontroleerd. Datums zijn ISO 8601-tekst,
 * bedragen gehele centen (D-070).
 */

export type ClientStatus = 'prospect' | 'active' | 'paused' | 'ended';
export type AppointmentStatus = 'planned' | 'completed' | 'cancelled';
export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';
export type StaffRoleKey = 'owner' | 'trainer';

// --- inloggen en sessie -------------------------------------------------------------------------

export interface TenantLookup {
  tenantId: string;
  name: string;
  primaryColor: string | null;
  branding: Branding | null;
  /** Relatief pad van het logo, of `null`. */
  logoUrl: string | null;
}

export interface TenantUser {
  id: string;
  email: string;
  tenantId: string;
}

export interface TenantLoginResult {
  user: TenantUser;
  expiresIn: number;
}

export interface TenantMe {
  userId: string;
  tenantId: string;
  sessionId: string;
}

export interface OwnAccess {
  permissions: string[];
}

export interface TenantModuleStatus {
  key: ModuleKey;
  enabled: boolean;
  allowedByPlan: boolean;
  enabledByTenant: boolean;
}

export interface TenantBrandingResult {
  tenantId: string;
  name: string;
  branding: Branding | null;
  logoUrl: string | null;
}

export interface OwnSession {
  id: string;
  device: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}

export interface ConsentOffer {
  type: string;
  version: string;
  required: boolean;
  title: string;
  text: string;
}

export interface InvitationPreview {
  tenantId: string;
  tenantName: string;
  primaryColor: string | null;
  branding: Branding | null;
  logoUrl: string | null;
  email: string;
  expiresAt: string;
  consents: ConsentOffer[];
}

export interface AcceptInvitationInput {
  token: string;
  password: string;
  consents?: { type: string; version: string }[];
}

// --- personeel en uitnodigingen -----------------------------------------------------------------

export interface StaffInvitation {
  id: string;
  email: string;
  roleKey: string;
  status: InvitationStatus;
  expiresAt: string;
  createdAt?: string;
}

export interface StaffUser {
  id: string;
  email: string;
  status: 'active' | 'deactivated';
  roles: string[];
  lastLoginAt: string | null;
  createdAt: string;
}

export interface ListUsersQuery {
  limit?: number;
  cursor?: string;
  status?: 'active' | 'deactivated';
  roleKey?: 'owner' | 'trainer' | 'client';
}

// --- klanten ------------------------------------------------------------------------------------

export interface ClientProfile {
  dateOfBirth: string | null;
  sex: string | null;
  heightCm: number | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  updatedAt: string;
}

export type ProfileInput = Partial<Omit<ClientProfile, 'updatedAt'>>;

export interface ClientSummary {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  status: ClientStatus;
  hasAccount: boolean;
  intakeOpenForClient: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientDetail extends ClientSummary {
  profile: ClientProfile | null;
}

export interface CreateClientInput {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  status?: ClientStatus;
  profile?: ProfileInput;
}

export interface UpdateClientInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string | null;
  intakeOpenForClient?: boolean;
}

export interface ListClientsQuery {
  limit?: number;
  cursor?: string;
  includeTotal?: boolean;
  q?: string;
  status?: ClientStatus;
  archived?: boolean;
}

export interface StatusChange {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  changedBy: string | null;
  changedAt: string;
}

export interface Goal {
  id: string;
  description: string;
  targetDate: string | null;
  status: 'open' | 'achieved' | 'abandoned' | string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateGoalInput {
  description?: string;
  targetDate?: string | null;
  status?: 'open' | 'achieved' | 'abandoned';
  archived?: boolean;
}

export interface Preference {
  key: string;
  value: string;
  updatedAt: string;
}

export interface CoachNote {
  id: string;
  authorUserId: string;
  body: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntakeQuestion {
  questionKey: string;
  questionText: string;
  helpText: string | null;
  answerType: string;
  options: string[];
  required: boolean;
  position: number;
}

export interface IntakeFormVersion {
  id: string;
  versionNo: number;
  status: string;
  publishedAt: string | null;
  questions: IntakeQuestion[];
}

export interface IntakeFormSummary {
  id: string;
  name: string;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface IntakeForm extends IntakeFormSummary {
  versions: IntakeFormVersion[];
}

export interface IntakeSummary {
  id: string;
  clientId: string;
  formVersionId: string;
  status: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface IntakeAnswer {
  questionKey: string;
  questionText: string;
  answerType: string;
  value: string | string[];
}

export interface IntakeDetail extends IntakeSummary {
  questions: IntakeQuestion[];
  answers: IntakeAnswer[];
}

export type AnswerValue = string | number | boolean | string[];

export interface ClientDocument {
  id: string;
  title: string;
  visibleToClient: boolean;
  archivedAt: string | null;
  createdAt: string;
  file: {
    id: string;
    status: string;
    mimeType: string;
    sizeBytes: number;
    originalName: string | null;
  };
}

export interface CreateDocumentInput {
  title: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  visibleToClient?: boolean;
}

export interface DocumentUpload {
  documentId: string;
  fileId: string;
  upload: UploadTarget;
}

export interface DownloadUrl {
  url: string;
  expiresAt: string;
}

export interface ConsentDefinition {
  type: string;
  version: string;
  required: boolean;
  title: string;
  text: string;
}

export interface Consent {
  id: string;
  consentType: string;
  version: string;
  source: string;
  grantedAt: string;
  withdrawnAt: string | null;
}

export interface ClientInvitation {
  id: string;
  email: string;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
}

// --- pakketten ----------------------------------------------------------------------------------

export interface ServicePackage {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  durationDays: number | null;
  status: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePackageInput {
  name: string;
  description?: string;
  priceCents: number;
  currency?: string;
  durationDays?: number;
}

export interface UpdatePackageInput {
  name?: string;
  description?: string | null;
  priceCents?: number;
  currency?: string;
  durationDays?: number | null;
  archived?: boolean;
}

/** Momentopname van het pakket bij het koppelen (D-135). */
export interface ClientPackage {
  id: string;
  clientId: string;
  packageId: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  durationDays: number | null;
  startsOn: string;
  endsOn: string | null;
  status: string;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LinkPackageInput {
  packageId: string;
  startsOn: string;
  endsOn?: string;
}

export interface UpdateClientPackageInput {
  startsOn?: string;
  endsOn?: string | null;
  status?: 'ended' | 'cancelled';
}

// --- planning -----------------------------------------------------------------------------------

export interface Appointment {
  id: string;
  clientId: string;
  clientName: string | null;
  trainerUserId: string;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus | string;
  title: string | null;
  location: string | null;
  isOnline: boolean;
  notes: string | null;
  cancelledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAppointmentInput {
  clientId: string;
  startsAt: string;
  endsAt: string;
  trainerUserId?: string;
  title?: string;
  location?: string;
  isOnline?: boolean;
  notes?: string;
}

export interface UpdateAppointmentInput {
  startsAt?: string;
  endsAt?: string;
  trainerUserId?: string;
  title?: string | null;
  location?: string | null;
  isOnline?: boolean;
  notes?: string | null;
}

export interface ListAppointmentsQuery {
  includeTotal?: boolean;
  limit?: number;
  cursor?: string;
  from?: string;
  to?: string;
  clientId?: string;
  trainerUserId?: string;
  status?: AppointmentStatus;
}

// --- privacy (P2.5) -----------------------------------------------------------------------------

export type ExportJobStatus = 'queued' | 'generating' | 'ready' | 'failed' | 'expired';
export type DeletionJobStatus = 'scheduled' | 'cancelled' | 'purging' | 'completed' | 'failed';

export interface ExportJob {
  id: string;
  clientId: string | null;
  status: ExportJobStatus | string;
  requestedAt: string;
  startedAt: string | null;
  readyAt: string | null;
  expiresAt: string | null;
  expiredAt: string | null;
  sizeBytes: number | null;
  errorCode: string | null;
}

export interface DeletionJob {
  id: string;
  clientId: string | null;
  clientName: string | null;
  status: DeletionJobStatus | string;
  requestedAt: string;
  executeAfter: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  attempts: number;
  executedAt: string | null;
  completedAt: string | null;
}

export interface ListPrivacyJobsQuery {
  includeTotal?: boolean;
  limit?: number;
  cursor?: string;
  clientId?: string;
}

// --- training: oefeningendatabase (P3.1) ---------------------------------------------------------

export type ExerciseStatus = 'active' | 'archived';
export type ExerciseMuscleRole = 'primary' | 'secondary';

export interface ExerciseMuscleGroup {
  muscleGroup: string;
  role: ExerciseMuscleRole;
}

export interface Exercise {
  id: string;
  name: string;
  instructions: string | null;
  status: ExerciseStatus;
  archivedAt: string | null;
  /** `platform` is voorbehouden aan een latere basisset (D-137); in P3 altijd `tenant`. */
  scope: 'tenant' | 'platform';
  muscleGroups: ExerciseMuscleGroup[];
  equipment: string[];
  mediaCount: number;
  alternativesCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExerciseMedia {
  id: string;
  kind: 'image' | 'video';
  caption: string | null;
  position: number;
  contentType: string;
  sizeBytes: number;
  /** Status van het bestand: `pending_upload`, `scanning`, `available` of `rejected`. */
  status: string;
  /** Alleen bij `rejected`: de scanuitkomst, nooit een virusnaam. */
  rejectionReason?: string;
}

export interface ExerciseAlternative {
  alternativeExerciseId: string;
  name: string;
  status: ExerciseStatus;
  position: number;
  note: string | null;
}

export interface ExerciseDetail extends Exercise {
  media: ExerciseMedia[];
  alternatives: ExerciseAlternative[];
}

export interface ExerciseMuscleGroupInput {
  muscleGroup: string;
  role?: ExerciseMuscleRole;
}

export interface CreateExerciseInput {
  name: string;
  instructions?: string;
  muscleGroups?: ExerciseMuscleGroupInput[];
  equipment?: string[];
}

export interface UpdateExerciseInput {
  name?: string;
  /** `null` wist de instructies. */
  instructions?: string | null;
  /** Aanwezig betekent: vervang de hele set. */
  muscleGroups?: ExerciseMuscleGroupInput[];
  /** Aanwezig betekent: vervang de hele set. */
  equipment?: string[];
}

export interface ListExercisesQuery {
  q?: string;
  /** Kommagescheiden codes; binnen één parameter geldt "een van". */
  muscleGroup?: string;
  equipment?: string;
  status?: 'active' | 'archived' | 'all';
  limit?: number;
  cursor?: string;
  includeTotal?: boolean;
}

export interface ExerciseAlternativeInput {
  alternativeExerciseId: string;
  note?: string | null;
}

export interface RegisterExerciseMediaInput {
  filename: string;
  contentType: string;
  sizeBytes: number;
  caption?: string;
}

export interface UpdateExerciseMediaInput {
  caption?: string | null;
  position?: number;
}

export interface ExerciseMediaUpload {
  media: ExerciseMedia;
  upload: UploadTarget;
}

export interface TrainingClassification {
  muscleGroups: string[];
  muscleRoles: ExerciseMuscleRole[];
  equipment: string[];
  media: {
    image: { contentTypes: string[]; maxBytes: number };
    video: { contentTypes: string[]; maxBytes: number };
    maxPerExercise: number;
    captionMaxLength: number;
  };
  limits: {
    nameMaxLength: number;
    instructionsMaxLength: number;
    maxMuscleGroups: number;
    maxEquipment: number;
    maxAlternatives: number;
    alternativeNoteMaxLength: number;
  };
}
