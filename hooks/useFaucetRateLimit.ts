"use client";

import { useState, useCallback, useEffect, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { useWalletStore } from '@/components/toolbox/stores/walletStore';

interface RateLimitStatus {
  allowed: boolean;
  reason?: 'user_limit_exceeded' | 'destination_limit_exceeded';
  resetTime?: Date;
  userClaimsInWindow: number;
  destinationClaimsInWindow: number;
  maxClaimsPerUser: number;
  maxClaimsPerDestination: number;
  isLoading: boolean;
  error?: string;
}

interface UseFaucetRateLimitOptions {
  faucetType: 'pchain' | 'evm';
  chainId?: string | number;
  address?: string;
  requireTestnet?: boolean;
  autoRefresh?: boolean;
  refreshInterval?: number; // in milliseconds
}

interface CachedRateLimitData {
  data: RateLimitStatus;
  timestamp: number;
}

const DEFAULT_STATUS: RateLimitStatus = {
  allowed: true,
  userClaimsInWindow: 0,
  destinationClaimsInWindow: 0,
  maxClaimsPerUser: 1,
  maxClaimsPerDestination: 2,
  isLoading: false
};

// Simple client-side cache to prevent redundant API calls
const rateLimitCache = new Map<string, CachedRateLimitData>();
const CACHE_TTL_MS = 60 * 1000; // 60 seconds cache
const COUNTDOWN_UPDATE_INTERVAL = 1000; // Update countdown every second for responsive UX

function getCacheKey(faucetType: string, destinationAddress: string, chainId?: string | number): string {
  return `${faucetType}:${destinationAddress}:${chainId || 'null'}`;
}

// localStorage helpers for persisting rate limit across refreshes
const LS_PREFIX = 'faucet-ratelimit:';

function getLSKey(faucetType: string, chainId?: string | number): string {
  return `${LS_PREFIX}${faucetType}:${chainId || 'default'}`;
}

function saveRateLimitToStorage(faucetType: string, chainId: string | number | undefined, status: RateLimitStatus): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getLSKey(faucetType, chainId);
    if (!status.allowed && status.resetTime) {
      localStorage.setItem(key, JSON.stringify({
        resetTime: status.resetTime.toISOString(),
        reason: status.reason,
        savedAt: Date.now(),
      }));
    } else if (status.allowed) {
      localStorage.removeItem(key);
    }
  } catch { /* localStorage unavailable */ }
}

function loadRateLimitFromStorage(faucetType: string, chainId?: string | number): { resetTime: Date; reason?: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const key = getLSKey(faucetType, chainId);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const resetTime = new Date(parsed.resetTime);
    // If reset time has passed, clean up and return null
    if (resetTime.getTime() <= Date.now()) {
      localStorage.removeItem(key);
      return null;
    }
    return { resetTime, reason: parsed.reason };
  } catch {
    return null;
  }
}

export const useFaucetRateLimit = (options: UseFaucetRateLimitOptions) => {
  const { faucetType, chainId, address, requireTestnet = true, autoRefresh = false, refreshInterval = 60000 } = options;
  const { data: session } = useSession();
  const { walletEVMAddress, pChainAddress, isTestnet } = useWalletStore();
  
  // Initialize from localStorage for instant UI on page refresh
  const [status, setStatus] = useState<RateLimitStatus>(() => {
    const stored = loadRateLimitFromStorage(faucetType, chainId);
    if (stored) {
      return {
        ...DEFAULT_STATUS,
        allowed: false,
        reason: stored.reason as RateLimitStatus['reason'],
        resetTime: stored.resetTime,
        isLoading: false,
      };
    }
    return DEFAULT_STATUS;
  });
  const [timeUntilReset, setTimeUntilReset] = useState<string | null>(null);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const countdownRef = useRef<NodeJS.Timeout | null>(null);
  const isFetchingRef = useRef(false);

  const destinationAddress = address !== undefined ? address : faucetType === 'pchain' ? pChainAddress : walletEVMAddress;
  const networkReady = !requireTestnet || isTestnet;

  const checkRateLimit = useCallback(async (forceRefresh = false) => {
    if (!session?.user || !destinationAddress || !networkReady) {
      setStatus(DEFAULT_STATUS);
      return;
    }

    // Prevent concurrent requests
    if (isFetchingRef.current) return;

    const cacheKey = getCacheKey(faucetType, destinationAddress, chainId);
    
    // Check cache first (unless force refresh)
    if (!forceRefresh) {
      const cached = rateLimitCache.get(cacheKey);
      if (cached && (Date.now() - cached.timestamp) < CACHE_TTL_MS) {
        setStatus(cached.data);
        return;
      }
    }

    isFetchingRef.current = true;
    setStatus(prev => ({ ...prev, isLoading: true, error: undefined }));

    try {
      const params = new URLSearchParams({
        faucetType,
        address: destinationAddress
      });
      
      if (chainId !== undefined) {
        params.set('chainId', chainId.toString());
      }

      const response = await fetch(`/api/faucet-rate-limit?${params}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Failed to check rate limit');
      }

      const newStatus: RateLimitStatus = {
        allowed: data.allowed,
        reason: data.reason,
        resetTime: data.resetTime ? new Date(data.resetTime) : undefined,
        userClaimsInWindow: data.userClaimsInWindow,
        destinationClaimsInWindow: data.destinationClaimsInWindow,
        maxClaimsPerUser: data.maxClaimsPerUser,
        maxClaimsPerDestination: data.maxClaimsPerDestination,
        isLoading: false
      };

      // Update cache
      rateLimitCache.set(cacheKey, {
        data: newStatus,
        timestamp: Date.now()
      });

      // Persist to localStorage so cooldown survives page refresh
      saveRateLimitToStorage(faucetType, chainId, newStatus);

      setStatus(newStatus);
    } catch (error) {
      setStatus(prev => ({
        ...prev,
        isLoading: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }));
    } finally {
      isFetchingRef.current = false;
    }
  }, [session?.user, destinationAddress, networkReady, faucetType, chainId]);

  // Format time until reset
  const formatTimeUntilReset = useCallback((resetTime: Date): string => {
    const now = Date.now();
    const diffMs = resetTime.getTime() - now;
    
    if (diffMs <= 0) return 'now';
    
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diffMs % (1000 * 60)) / 1000);
    
    if (hours > 0) {
      return `${hours}h ${minutes}m`;
    } else if (minutes > 0) {
      return `${minutes}m`;
    } else {
      return `${seconds}s`;
    }
  }, []);

  // Update countdown timer (less frequently - every 10 seconds)
  useEffect(() => {
    if (status.resetTime && !status.allowed) {
      const updateCountdown = () => {
        const formatted = formatTimeUntilReset(status.resetTime!);
        setTimeUntilReset(formatted);
        
        // If reset time has passed, refresh the rate limit status
        if (status.resetTime!.getTime() <= Date.now()) {
          checkRateLimit(true); // Force refresh when timer expires
        }
      };
      
      updateCountdown();
      countdownRef.current = setInterval(updateCountdown, COUNTDOWN_UPDATE_INTERVAL);
      
      return () => {
        if (countdownRef.current) {
          clearInterval(countdownRef.current);
        }
      };
    } else {
      setTimeUntilReset(null);
    }
  }, [status.resetTime, status.allowed, formatTimeUntilReset, checkRateLimit]);

  // Auto refresh
  useEffect(() => {
    if (autoRefresh && session?.user && destinationAddress && networkReady) {
      checkRateLimit();
      intervalRef.current = setInterval(() => checkRateLimit(true), refreshInterval);
      
      return () => {
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
        }
      };
    }
  }, [autoRefresh, refreshInterval, session?.user, destinationAddress, networkReady, checkRateLimit]);

  // Check on mount or when dependencies change
  useEffect(() => {
    if (session?.user && destinationAddress && networkReady) {
      checkRateLimit();
    } else if (!destinationAddress) {
      const stored = loadRateLimitFromStorage(faucetType, chainId);
      if (stored && stored.reason === 'user_limit_exceeded') {
        setStatus({
          ...DEFAULT_STATUS,
          allowed: false,
          reason: stored.reason as RateLimitStatus['reason'],
          resetTime: stored.resetTime,
          isLoading: false,
        });
      } else {
        setStatus(DEFAULT_STATUS);
      }
    }
  }, [session?.user, destinationAddress, networkReady, faucetType, chainId]);

  const getRateLimitMessage = useCallback((): string => {
    if (status.isLoading) return 'Checking...';
    if (status.error) return status.error;
    if (status.allowed) return 'Ready to claim';
    
    if (status.reason === 'user_limit_exceeded') {
      return timeUntilReset 
        ? `You can claim again in ${timeUntilReset}`
        : 'Daily limit reached';
    }
    
    if (status.reason === 'destination_limit_exceeded') {
      return timeUntilReset
        ? `This address can receive tokens again in ${timeUntilReset}`
        : 'Address daily limit reached';
    }
    
    return 'Rate limited';
  }, [status, timeUntilReset]);

  // Called after a 429 from the claim endpoint to immediately disable the button
  const markRateLimited = useCallback(() => {
    // Assume 24h cooldown (standard faucet window) — will be corrected on next API check
    const resetTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const limitedStatus: RateLimitStatus = {
      ...status,
      allowed: false,
      reason: 'user_limit_exceeded',
      resetTime,
      isLoading: false,
    };
    setStatus(limitedStatus);
    saveRateLimitToStorage(faucetType, chainId, limitedStatus);
    // Also refresh from API to get the real resetTime
    setTimeout(() => checkRateLimit(true), 500);
  }, [status, faucetType, chainId, checkRateLimit]);

  return {
    ...status,
    timeUntilReset,
    checkRateLimit: () => checkRateLimit(true), // Expose force refresh version
    markRateLimited,
    getRateLimitMessage,
    canClaim: status.allowed && !status.isLoading && !status.error && networkReady && !!destinationAddress
  };
};
