// The existing floor exchange stores the occupancy array as JSON. Capability
// objects are ignored by SQL's string membership check for occupied table IDs.
export const floorCapabilities = {capabilities: {disableTables: true, retryFloor: true}} as const;

export function withoutUnknownSeats<T>(table: T): T {
 if (!table || typeof table !== 'object' || !('seats' in table) || (table.seats !== 0 && table.seats !== null)) return table;
 const {seats, ...rest} = table;
 return rest as T;
}
