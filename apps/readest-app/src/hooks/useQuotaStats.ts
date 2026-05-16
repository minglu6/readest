import { QuotaType, UserPlan } from '@/types/quota';

/**
 * Post-SSO migration: per-user subscription plans + quota allowances are
 * gone (Stripe/IAP/AI/TTS deleted in PR3). `useQuotaStats` is kept as a
 * compatibility shim so callsites (Library `SettingsMenu`, the profile
 * page) keep compiling; both `quotas` and `userProfilePlan` return
 * inert defaults that downstream UI treats as "no quota info to show".
 */
export const useQuotaStats = (_briefName = false) => {
  const quotas: QuotaType[] = [];
  const userProfilePlan: UserPlan = 'free';

  return {
    quotas,
    userProfilePlan,
  };
};
