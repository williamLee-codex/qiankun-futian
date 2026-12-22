export const exactFarmFriendRuntimeCatalog: string;
export function verifyScopedFarmFriendRuntime(pool: {
  options?: { user?: string; database?: string };
  query(sql:string): Promise<{ rows: unknown[] }>;
}): Promise<boolean>;

export const verifyScopedFarmFriendReleaseRuntime: typeof verifyScopedFarmFriendRuntime;
