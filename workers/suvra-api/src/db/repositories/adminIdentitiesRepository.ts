import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SuvraDatabase } from '../client';
import { ADMIN_PROVIDERS, ADMIN_ROLES, type AdminIdentityRole } from '../constants';
import { adminIdentities } from '../schema';
import type { AdminIdentityRow } from '../types';

const UpsertAdminIdentitySchema = z
  .object({
    id: z.string().trim().min(8).max(64).optional(),
    provider: z.enum(ADMIN_PROVIDERS).default('cloudflare_access'),
    providerSubject: z.string().trim().min(1).max(255),
    issuer: z
      .string()
      .trim()
      .url()
      .refine((url) => url.startsWith('https://') && url.endsWith('.cloudflareaccess.com'), {
        message: 'Issuer must use HTTPS *.cloudflareaccess.com.',
      }),
    verifiedEmail: z.string().trim().email().max(160),
    role: z.enum(ADMIN_ROLES),
    isActive: z.boolean().default(true),
  })
  .strict();

export type RegisterAdminIdentityInput = z.input<typeof UpsertAdminIdentitySchema>;

export interface VerifiedSubjectLookup {
  provider?: 'cloudflare_access';
  issuer: string;
  providerSubject: string;
}

export interface PersistentAdminIdentityBoundary {
  resolveActiveRoleBySubject(lookup: VerifiedSubjectLookup): Promise<{
    identityId: string;
    role: AdminIdentityRole;
    verifiedEmail: string;
  } | null>;
  findBySubject(lookup: VerifiedSubjectLookup): Promise<{
    identityId: string;
    role: AdminIdentityRole;
    verifiedEmail: string;
    isActive: boolean;
  } | null>;
  findByEmail(
    email: string,
    provider?: 'cloudflare_access'
  ): Promise<{
    identityId: string;
    role: AdminIdentityRole;
    verifiedEmail: string;
    issuer: string;
    providerSubject: string;
    isActive: boolean;
  } | null>;
}

export function createAdminIdentitiesRepository(
  db: SuvraDatabase
): PersistentAdminIdentityBoundary & {
  registerExplicitIdentity(
    rawInput: RegisterAdminIdentityInput,
    nowIso?: string
  ): Promise<AdminIdentityRow>;
  setIdentityActiveStatus(
    id: string,
    isActive: boolean,
    nowIso?: string
  ): Promise<boolean>;
  listAllBounded(limit?: number): Promise<AdminIdentityRow[]>;
} {
  return {
    async findBySubject(lookup: VerifiedSubjectLookup) {
      const provider = lookup.provider ?? 'cloudflare_access';
      const [row] = await db
        .select({
          id: adminIdentities.id,
          role: adminIdentities.role,
          verifiedEmail: adminIdentities.verifiedEmail,
          isActive: adminIdentities.isActive,
        })
        .from(adminIdentities)
        .where(
          and(
            eq(adminIdentities.provider, provider),
            eq(adminIdentities.issuer, lookup.issuer),
            eq(adminIdentities.providerSubject, lookup.providerSubject)
          )
        )
        .limit(1);

      if (!row) {
        return null;
      }

      return {
        identityId: row.id,
        role: row.role as AdminIdentityRole,
        verifiedEmail: row.verifiedEmail,
        isActive: row.isActive === 1,
      };
    },

    async findByEmail(email: string, provider: 'cloudflare_access' = 'cloudflare_access') {
      const normalizedEmail = email.trim().toLowerCase();
      const [row] = await db
        .select({
          id: adminIdentities.id,
          role: adminIdentities.role,
          verifiedEmail: adminIdentities.verifiedEmail,
          issuer: adminIdentities.issuer,
          providerSubject: adminIdentities.providerSubject,
          isActive: adminIdentities.isActive,
        })
        .from(adminIdentities)
        .where(
          and(
            eq(adminIdentities.provider, provider),
            eq(adminIdentities.verifiedEmail, normalizedEmail)
          )
        )
        .limit(1);

      if (!row) {
        return null;
      }

      return {
        identityId: row.id,
        role: row.role as AdminIdentityRole,
        verifiedEmail: row.verifiedEmail,
        issuer: row.issuer,
        providerSubject: row.providerSubject,
        isActive: row.isActive === 1,
      };
    },

    async resolveActiveRoleBySubject(lookup: VerifiedSubjectLookup) {
      const provider = lookup.provider ?? 'cloudflare_access';
      const [row] = await db
        .select({
          id: adminIdentities.id,
          role: adminIdentities.role,
          verifiedEmail: adminIdentities.verifiedEmail,
          isActive: adminIdentities.isActive,
        })
        .from(adminIdentities)
        .where(
          and(
            eq(adminIdentities.provider, provider),
            eq(adminIdentities.issuer, lookup.issuer),
            eq(adminIdentities.providerSubject, lookup.providerSubject),
            eq(adminIdentities.isActive, 1)
          )
        )
        .limit(1);

      if (!row || row.isActive !== 1) {
        return null;
      }

      return {
        identityId: row.id,
        role: row.role as AdminIdentityRole,
        verifiedEmail: row.verifiedEmail,
      };
    },

    async registerExplicitIdentity(
      rawInput: RegisterAdminIdentityInput,
      nowIso = new Date().toISOString()
    ): Promise<AdminIdentityRow> {
      const input = UpsertAdminIdentitySchema.parse(rawInput);
      const id = input.id ?? crypto.randomUUID();
      const emailNormalized = input.verifiedEmail.toLowerCase();

      const [inserted] = await db
        .insert(adminIdentities)
        .values({
          id,
          provider: input.provider,
          providerSubject: input.providerSubject,
          issuer: input.issuer,
          verifiedEmail: emailNormalized,
          role: input.role,
          isActive: input.isActive ? 1 : 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .returning();

      return inserted!;
    },

    async setIdentityActiveStatus(
      id: string,
      isActive: boolean,
      nowIso = new Date().toISOString()
    ): Promise<boolean> {
      const result = await db
        .update(adminIdentities)
        .set({
          isActive: isActive ? 1 : 0,
          updatedAt: nowIso,
        })
        .where(eq(adminIdentities.id, id))
        .returning({ id: adminIdentities.id });

      return result.length > 0;
    },

    async listAllBounded(limit = 50): Promise<AdminIdentityRow[]> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
      return db
        .select({
          id: adminIdentities.id,
          provider: adminIdentities.provider,
          providerSubject: adminIdentities.providerSubject,
          issuer: adminIdentities.issuer,
          verifiedEmail: adminIdentities.verifiedEmail,
          role: adminIdentities.role,
          isActive: adminIdentities.isActive,
          createdAt: adminIdentities.createdAt,
          updatedAt: adminIdentities.updatedAt,
        })
        .from(adminIdentities)
        .orderBy(asc(adminIdentities.createdAt))
        .limit(safeLimit);
    },
  };
}
