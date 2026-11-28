/** Registers job handlers and keeps jobs moving. Imported by every API route (via api.ts). */
import 'server-only';
import './pipeline';
import { setRequestHook } from './http';
import { pumpJobs } from './jobs';

// API traffic advances unattended jobs (a closed tab, a restarted server)...
setRequestHook(() => pumpJobs());

// ...and so does a timer, since this edition runs as a long-lived Node server.
const holder = globalThis as unknown as { __rgfPump?: ReturnType<typeof setInterval> };
if (!holder.__rgfPump && process.env.JOBS_MANUAL !== '1' && process.env.NEXT_PHASE !== 'phase-production-build') {
  holder.__rgfPump = setInterval(() => pumpJobs(), 20_000);
  holder.__rgfPump.unref?.();
}

export const booted = true;
