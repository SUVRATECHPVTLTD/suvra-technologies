export type DatabaseProvisionState = 'not_provisioned';

export interface DatabaseReadinessReport {
  state: DatabaseProvisionState;
  ready: false;
  provider: 'cloudflare-d1-drizzle';
  note: string;
}

export interface DatabaseBoundary {
  getReadinessState(): DatabaseReadinessReport;
}

/**
 * B01 placeholder boundary for future Cloudflare D1 + Drizzle ORM integration (Phase B03).
 * Never reports fake connectivity or stores records in-memory pretending persistence.
 */
export const unprovisionedDatabaseBoundary: DatabaseBoundary = {
  getReadinessState(): DatabaseReadinessReport {
    return {
      state: 'not_provisioned',
      ready: false,
      provider: 'cloudflare-d1-drizzle',
      note: 'Cloudflare D1 binding and Drizzle migrations are intentionally deferred to Phase B03.',
    };
  },
};
