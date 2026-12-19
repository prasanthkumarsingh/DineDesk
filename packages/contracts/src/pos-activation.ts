export type PosBinding = {
 restaurantId: string;
 branchId: string;
 restaurantName: string;
 branchName: string;
};

export type PosPreview = PosBinding & {expiresAt: string};

export type PosActivationStatus =
 | {state: 'fresh' | 'review' | 'pending' | 'device_conflict' | 'unavailable'}
 | {state: 'activated'; binding: PosBinding; subscriptionError?: string; subscriptionEndsOn?: string};

export type PosActivationRequest =
 | {action: 'resume'}
 | {action: 'preview'; code: string}
 | {action: 'confirm'; code: string; restaurantId: string; branchId: string};
