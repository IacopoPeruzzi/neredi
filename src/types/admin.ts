// Types per la dashboard admin (riepilogo attività, modelli, ecc.).

export interface AdminUser {
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
  patientsCount: number;
  chatsCount: number;
  documentsCount: number;
  geminiCallCount: number;
  totalTokens: number;
  spentMoney: number;
  geminiCalls: {
    model: string;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    success: boolean;
    timestamp: string;
    keyType: string;
  }[];
}

export interface AdminStats {
  summary: {
    totalMoneySpent: number;
    totalCalls: number;
    successfulCalls: number;
    failedCalls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    registeredUsersCount: number;
  };
  apiKeys?: {
    free: {
      today: number;
      month: number;
      monthProjection: number;
      dailyLimit: number;
      daysUntilLimit: number | null;
      cost: number;
    };
    billing: {
      today: number;
      month: number;
      monthProjection: number;
      cost: number;
      costProjection: number;
      gdpCreditUsd: number;
      gdpCreditRemainingUsd: number;
    };
  };
  modelStats: { model: string; calls: number; input: number; output: number; cost: number }[];
  users: AdminUser[];
}
