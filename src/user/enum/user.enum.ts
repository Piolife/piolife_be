export enum UserStatus {
  ACTIVE = 'active',
  INACTIVE = 'inactive',
  BANNED = 'banned',
  /** User asked to delete their account; locked until admin completes it */
  DELETION_PENDING = 'deletion_pending',
  /** Personal data removed; the record is kept only for medical/financial history */
  DELETED = 'deleted',
}

/** Accounts that can't sign in and are never shown to other users */
export const BLOCKED_STATUSES: string[] = [
  UserStatus.BANNED,
  UserStatus.DELETION_PENDING,
  UserStatus.DELETED,
];

/** Message for a blocked account trying to sign in */
export const blockedStatusMessage = (status?: string): string | null => {
  if (status === UserStatus.BANNED) return 'This account has been suspended. Contact info@conzotplus.click.';
  if (status === UserStatus.DELETION_PENDING)
    return 'This account is being deleted at your request. Contact info@conzotplus.click to cancel.';
  if (status === UserStatus.DELETED) return 'No account found for this user, please signup';
  return null;
};

export enum UserRole {
  ADMIN = 'admin',
  USER = 'user',
  CLIENT = 'client',
  MEDICAL_PRACTITIONER = 'medical_practitioner',
  EMERGENCY_SERVICES = 'emergency_services',
  REAL_ESATE_SERVICES = 'real_estate_services',
  INSURANCE_SERVICES = 'insurance_services',
  PHAMACY_SERVICES = 'pharmacy_services',
  MEDICAL_LAB_SERVICES = 'medical_lab_services',
}
