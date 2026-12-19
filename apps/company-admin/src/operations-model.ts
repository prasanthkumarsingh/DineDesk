export type Branch = {id: string; name: string; activated_at?: string | null; last_contact?: string | null; last_activity?: string | null};
export type CompanyRestaurant = {id: string; name: string; restaurant_code: string; branches: Branch[]};
export type DirectoryRow = CompanyRestaurant & {
    branch_count: number; activated_count: number; last_activity: string | null;
    stop_reason?: string | null; subscription: string; plan: string | null; starts_on: string | null; ends_on: string | null;
    blocked: boolean; block_reason: string | null;
};
export type Term = {id: number; plan: string; starts_on: string; ends_on: string; trial: boolean};
type Attention = Pick<DirectoryRow, 'id' | 'name' | 'restaurant_code' | 'blocked' | 'ends_on'> & {expiring: boolean};
export type Directory = {
    rows: DirectoryRow[]; total: number; today: string; refreshed_at: string;
    metrics: {total: number; recent: number; expiring: number; blocked: number} | null;
    attention: Attention[] | null; terms: Term[] | null;
};
export type Rpc = <T>(name: string, args?: Record<string, unknown>) => Promise<T>;
