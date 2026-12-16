export interface SalesSyncSettingsFormState {
  status: "idle" | "error";
  message?: string;
}

export const initialSalesSyncSettingsFormState: SalesSyncSettingsFormState = { status: "idle" };

export interface BackfillState {
  status: "idle" | "success" | "error";
  message?: string;
  remaining?: number;
}

export const initialBackfillState: BackfillState = { status: "idle" };

export interface TestSyncState {
  status: "idle" | "success" | "error";
  message?: string;
}

export const initialTestSyncState: TestSyncState = { status: "idle" };
