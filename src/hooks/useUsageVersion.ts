import { useSyncExternalStore } from 'react';
import { getUsageVersion, subscribeUsage } from '../lib/usageLog';

/** 사용량이 기록될 때마다 다시 그리도록 구독합니다. */
export function useUsageVersion() {
  return useSyncExternalStore(subscribeUsage, getUsageVersion);
}
