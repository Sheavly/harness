import type { z } from 'zod';
import type {
  approvalConcernSchema,
  approvalIdSchema,
  approvalOptionSchema,
  approvalRequestSchema,
  approvalResponseSchema,
} from './approval.validator.js';

export type ApprovalId = z.infer<typeof approvalIdSchema>;

export type ApprovalConcern = z.infer<typeof approvalConcernSchema>;

export type ApprovalResponse = z.infer<typeof approvalResponseSchema>;

export type ApprovalOption = z.infer<typeof approvalOptionSchema>;

export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
