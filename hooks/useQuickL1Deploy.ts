'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientDeployRequest, DeployResponse, DeploymentJob } from '@/lib/quick-l1/types';
import { readJsonResponse } from '@/lib/api/read-json-response';

/**
 * Client-side wrapper for the Basic L1 Setup deploy + status endpoints.
 *
 * Split into two hooks so the intake form and progress screen each only
 * pull in what they need:
 *   - `useStartDeployment`: one-shot mutation for the form
 *   - `useDeploymentStatus`: polling read for the progress screen
 */

export function useStartDeployment() {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const deploy = useCallback(async (request: ClientDeployRequest): Promise<string | null> => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/quick-l1/deploy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      // A non-2xx reply throws with the server's text; an HTML page throws with its HTTP status
      const data = await readJsonResponse<DeployResponse>(res);
      return data.jobId;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setSubmitting(false);
    }
  }, []);

  return { deploy, submitting, error };
}

/**
 * Polls /api/quick-l1/status/:jobId on a ~2s interval. Stops polling
 * automatically when the job reaches a terminal state ('complete' or
 * 'failed') so we don't burn requests after the work is done.
 */
export function useDeploymentStatus(jobId: string | null) {
  const [job, setJob] = useState<DeploymentJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!jobId) return;

    let cancelled = false;
    const tick = async () => {
      try {
        setLoading(true);
        const res = await fetch(`/api/quick-l1/status/${encodeURIComponent(jobId)}`, { cache: 'no-store' });
        const next = await readJsonResponse<DeploymentJob>(res);
        if (cancelled) return;
        setJob(next);
        // Stop polling at a terminal state.
        if (next.status !== 'complete' && next.status !== 'failed') {
          timerRef.current = setTimeout(tick, 2000);
        }
      } catch (e) {
        if (!cancelled) {
          setError((e as Error).message);
          // Retry with backoff: transient network hiccups shouldn't kill the screen.
          timerRef.current = setTimeout(tick, 4000);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    tick();

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [jobId]);

  return { job, loading, error };
}
