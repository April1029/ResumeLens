import type { ReactNode } from 'react';
import type { TaskStep } from '../components/TaskSteps';

/** Mark step `i` running and every earlier step done. */
export const advance = (labels: string[], i: number, done: Record<number, ReactNode> = {}): TaskStep[] =>
  labels.map((label, k) => ({ label, done: done[k], status: k < i ? 'done' : k === i ? 'running' : 'waiting' }));
