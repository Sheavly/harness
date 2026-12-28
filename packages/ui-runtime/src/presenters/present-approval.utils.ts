import type { ApprovalOption, ApprovalRequest } from '@sheavly/protocol/approval/approval.types';
import type { Child } from '@sheavly/ui/builders/builders.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { approvalDetails } from './approval-parts.utils.js';
import { harnessAction } from './harness-action.utils.js';
import {
  APPROVAL_OPTION_IDS,
  APPROVAL_OPTION_LABELS,
  MAX_SHOWN_LINE_CHARS,
  MAX_SKIP_MESSAGE_CHARS,
  RUNNING_APPROVAL_OPTIONS,
  VIEW_KEYS,
} from './presenters.constants.js';
import type { PresentedView } from './presenters.types.js';
import { presentedView, presentSafely, viewKeyOf } from './presented-view.utils.js';
import { shownTitle } from './shown-text.utils.js';

/**
 * The options to offer: exactly the request's own, once each and in its order. When the view did
 * not show the whole request, the answers that run the command or grant it are left out and only
 * the ones that skip it remain. An option is never added: nothing in the request's text can.
 */
function optionsToOffer(params: { request: ApprovalRequest; complete: boolean }): ApprovalOption[] {
  const { request, complete } = params;
  const offered = [...new Set(request.options)];

  if (complete) return offered;

  return offered.filter(
    (option) => !(RUNNING_APPROVAL_OPTIONS as readonly string[]).includes(option),
  );
}

/** What answering with `option` sends: the request's id and the fixed decision, never text of the request. */
function answerOf(params: { request: ApprovalRequest; option: ApprovalOption }) {
  const { request, option } = params;

  return harnessAction({
    name: 'answer-approval',
    payload: { approval: request.id, response: { decision: option } },
  });
}

/**
 * The component of one option: a button, or for `skip_with_message` a form with one line of text
 * (the decision is fixed in the payload, only the message is the user's) behind a section that
 * starts closed, so the answer that runs the command is the one that stands out and the form
 * does not take the view. Only `approve` is a primary button.
 */
function optionComponent(params: { request: ApprovalRequest; option: ApprovalOption }): Child {
  const { request, option } = params;
  const id = APPROVAL_OPTION_IDS[option];
  const label = APPROVAL_OPTION_LABELS[option];
  const action = answerOf({ request, option });

  if (option === 'skip_with_message') {
    return ui.section(
      { id: `${id}-section`, title: label, level: 3, collapsible: 'closed' },
      ui.form({
        id,
        fields: [
          {
            kind: 'text',
            name: 'message',
            label: 'Message to the agent',
            required: true,
            maxLength: MAX_SKIP_MESSAGE_CHARS,
          },
        ],
        submit: { label, action },
      }),
    );
  }

  return ui.button({ id, label, action, style: option === 'approve' ? 'primary' : 'default' });
}

/** The answers, or the line that says there are none. */
function answerParts(params: {
  request: ApprovalRequest;
  options: readonly ApprovalOption[];
}): Child[] {
  const { request, options } = params;

  if (options.length === 0) {
    return [ui.text({ content: 'No answer can be given here.', tone: 'muted' })];
  }

  return options.map((option) => optionComponent({ request, option }));
}

/**
 * An approval request as a panel view: the command exactly as it will run, why it needs asking,
 * what a grant keeps, and one answer for each option the request offers, each sending
 * `answer-approval` (a typed `approvalResponseSchema` answer, which `approvalResponseOfferedBy`
 * of the request's options accepts). A command or a list too long to show whole is said so and
 * then only skips are offered, as a cut approval offers skip only. Pure; never throws: a request
 * that is not what it claims to be (a missing command, a throwing getter) is a view that offers to
 * skip it when it can be skipped and nothing else, never to run it.
 */
export function presentApproval(request: ApprovalRequest): PresentedView {
  return presentSafely({
    kind: VIEW_KEYS.approval,
    surface: 'panel',
    title: 'Approval needed',
    idOf: () => request.id,
    present: () => approvalView(request),
    fallback: () => skipOnlyView(request),
  });
}

/**
 * What an approval that could not be shown offers: to skip it, when its id is a string and its
 * options include `skip` (an answer the request did not offer is refused by the registry anyway),
 * and nothing else. `undefined` when it cannot even be skipped.
 */
function skipOnlyView(request: ApprovalRequest): PresentedView | undefined {
  const id: unknown = request.id;
  const options: unknown = request.options;

  if (typeof id !== 'string' || !Array.isArray(options) || !options.includes('skip')) {
    return undefined;
  }

  return presentedView({
    key: viewKeyOf({ kind: VIEW_KEYS.approval, name: id }),
    surface: 'panel',
    title: 'Approval needed',
    build: () =>
      ui.section(
        { id: 'approval', title: 'This approval could not be shown' },
        ui.text({ content: 'It can only be skipped from here.', tone: 'warning' }),
        optionComponent({ request, option: 'skip' }),
      ),
  });
}

/** The approval itself, which throws on a request that is not one: `presentApproval` guards it. */
function approvalView(request: ApprovalRequest): PresentedView {
  const details = approvalDetails(request);
  const options = optionsToOffer({ request, complete: details.complete });

  return presentedView({
    key: viewKeyOf({ kind: VIEW_KEYS.approval, name: request.id }),
    surface: 'panel',
    title: `Approval needed: ${request.tool}`,
    build: () =>
      ui.section(
        {
          id: 'approval',
          title: `${shownTitle({ text: request.tool, maxChars: MAX_SHOWN_LINE_CHARS })} wants to run this`,
        },
        ...details.parts,
        ...answerParts({ request, options }),
      ),
  });
}
