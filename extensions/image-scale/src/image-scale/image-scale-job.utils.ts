import type {
  WorkerJob,
  WorkerResourceLimits,
} from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import {
  IMAGE_SCALE_CALL_BUDGET_MS,
  IMAGE_SCALE_DEADLINE_MS,
  IMAGE_SCALE_FIRST_TURNED_ORIENTATION,
  IMAGE_SCALE_MAX_INPUT_PIXELS,
  IMAGE_SCALE_QUALITY,
  IMAGE_SCALE_WORKER_LIMITS,
} from './image-scale.constants.js';
import type {
  ImagePlan,
  ImagePlans,
  ImageScaleWorkerInput,
  ImageScaleWorkerOutput,
} from './image-scale.types.js';
import { parseWorkerOutput } from './image-scale-output.validator.js';

/** The job that makes the files of `plan` from `bytes` in the worker: its file, caps, heap limits and the check of its answer. */
export function imageScaleJobFor(params: {
  bytes: Uint8Array;
  mediaType: string;
  declared: { width: number; height: number };
  plans: ImagePlans;
  workerUrl: URL;
  resourceLimits?: WorkerResourceLimits;
  deadlineMs?: number;
}): WorkerJob<ImageScaleWorkerOutput> {
  const { bytes, mediaType, declared, plans, workerUrl } = params;
  const {
    resourceLimits = { ...IMAGE_SCALE_WORKER_LIMITS },
    deadlineMs = IMAGE_SCALE_DEADLINE_MS,
  } = params;
  const input: ImageScaleWorkerInput = {
    bytes,
    mediaType,
    declared,
    plans,
    firstTurnedOrientation: IMAGE_SCALE_FIRST_TURNED_ORIENTATION,
    maxInputPixels: IMAGE_SCALE_MAX_INPUT_PIXELS,
    quality: IMAGE_SCALE_QUALITY,
  };
  const filesOf = (plan: ImagePlan) => (plan.kind === 'tiles' ? plan.boxes.length : 1);

  return {
    workerUrl,
    workerData: input,
    resourceLimits,
    deadlineMs,
    budgetMs: IMAGE_SCALE_CALL_BUDGET_MS,
    parseOutput: (value) =>
      parseWorkerOutput({
        value,
        mediaType,
        maxFiles: Math.max(filesOf(plans.upright), filesOf(plans.turned)),
      }),
  };
}
