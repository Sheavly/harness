import type { z } from 'zod';
import type {
  taskIdSchema,
  taskInfoSchema,
  taskKindSchema,
  taskStatusSchema,
} from './task.validator.js';

export type TaskKind = z.infer<typeof taskKindSchema>;

export type TaskId = z.infer<typeof taskIdSchema>;

export type TaskStatus = z.infer<typeof taskStatusSchema>;

export type TaskInfo = z.infer<typeof taskInfoSchema>;
