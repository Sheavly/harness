import { ATTACHMENT_ROUTES } from '@sheavly/protocol/api/attachment-routes.constants';
import type { RouteName } from '@sheavly/protocol/api/api.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { InvalidParamError } from '../errors/invalid-param.errors.js';

/** Whether `name` is a route on attachments (upload or download). */
export function isAttachmentRoute(name: RouteName): boolean {
  return name in ATTACHMENT_ROUTES;
}

/**
 * Checks the conversation id and attachment reference of an attachment route before they are put
 * in a URL, so `.` or `..` cannot be normalised into another route. Throws `InvalidParamError`;
 * other routes are left as they are.
 */
export function checkAttachmentParams(params: {
  name: RouteName;
  call: Record<string, unknown>;
}): void {
  const { name, call } = params;

  if (!isAttachmentRoute(name)) return;

  // The ids an attachment route's path holds, by the name of the parameter.
  const schemas = { id: conversationIdSchema, attachment: attachmentRefSchema };

  const { path } = ATTACHMENT_ROUTES[name as keyof typeof ATTACHMENT_ROUTES];

  for (const [param, schema] of Object.entries(schemas)) {
    if (path.includes(`{${param}}`) && !schema.safeParse(call[param]).success) {
      throw new InvalidParamError({ route: name, param });
    }
  }
}
