import { boolean, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { at, createdAt, id, updatedAt } from '@/platform/db/columns';

const ts = () => timestamp({ withTimezone: true });

/** Comptes (clients et personnel). Les cinq premières tables suivent le modèle de Better Auth. */
export const users = pgTable('users', {
  id: id(),
  name: text().notNull(),
  /** Adresse technique en `.invalid` pour un compte créé avec un téléphone seul. */
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  phoneNumber: text().unique(),
  phoneNumberVerified: boolean().notNull().default(false),
  twoFactorEnabled: boolean().notNull().default(false),
  isStaff: boolean().notNull().default(false),
  /** active | invited | suspended | anonymized */
  status: text().notNull().default('active'),
  jobTitle: text(),
  lastLoginAt: at(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    token: text().notNull().unique(),
    userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: ts().notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: ts(),
    refreshTokenExpiresAt: ts(),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('accounts_user_idx').on(t.userId)],
);

export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: ts().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);

export const twoFactors = pgTable(
  'two_factors',
  {
    id: id(),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
    verified: boolean().default(true),
    failedVerificationCount: integer().default(0),
    lockedUntil: ts(),
  },
  (t) => [index('two_factors_user_idx').on(t.userId)],
);

/** Codes SMS à usage unique (vérification du téléphone, mot de passe oublié, suivi invité). Code haché. */
export const phoneCodes = pgTable(
  'phone_codes',
  {
    purpose: text().notNull(),
    phone: text().notNull(),
    codeHash: text().notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: ts().notNull(),
  },
  (t) => [primaryKey({ columns: [t.purpose, t.phone] })],
);

export const roles = pgTable('roles', {
  id: id(),
  code: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  isSystem: boolean().notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Le catalogue des permissions vit dans le code (platform/rbac) ; la base stocke leur attribution. */
export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid().notNull().references(() => roles.id, { onDelete: 'cascade' }),
    permission: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid().notNull().references(() => roles.id),
    grantedBy: uuid(),
    grantedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] }), index('user_roles_role_idx').on(t.roleId)],
);
