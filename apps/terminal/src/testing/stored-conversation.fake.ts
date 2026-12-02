import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { profileIdSchema } from '@sheavly/protocol/profile/profile.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';

/** Test-only: the profile a folder runs on, and another one. */
export const WORK_PROFILE = profileIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30');
export const HOME_PROFILE = profileIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b71');

/** Test-only: a conversation id that ends in `n` (1 to 9), so ids order as the tests say. */
export const storedId = (n: number) =>
  conversationIdSchema.parse(`7a1c0e55-2b3d-4c8e-9f60-1d2e3f4a5b6${String(n)}`);

/** Test-only: a stored conversation of `/work` on `WORK_PROFILE`, changed by `overrides`. */
export function storedConversation(
  overrides: Partial<StoredConversation> = {},
): StoredConversation {
  return {
    id: storedId(1),
    title: 'a title',
    modelId: modelIdSchema.parse('00000000-0000-4000-8000-000000000002'),
    effort: 'medium',
    workspace: '/work',
    profile: WORK_PROFILE,
    status: 'closed',
    startedAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}
