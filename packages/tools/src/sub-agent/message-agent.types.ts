import type {
  ChildSessionScope,
  SessionInfoView,
} from '@sheavly/runtime/sessions/session-scope.types';
import type { TaskControl } from '@sheavly/runtime/tasks/task-scope.types';
import type { AgentResumes } from './sub-agent-resumes.service.js';

/** The two things `message_agent` reads about a session before it sends. */
export type SessionLookup = Pick<SessionInfoView, 'get' | 'isReleased'>;

/**
 * What `message_agent` acts through: a `SessionInfoView` to look the target up and the
 * `ChildSessionScope` that sends to the children its extension owns. With `resumes` (the object
 * `start_agent` was given) and `taskControl` it also continues a sub-agent that stayed idle: its
 * starter's message starts the next run. Without them an idle sub-agent cannot be continued.
 */
export type MessageAgentOptions = {
  sessions: SessionLookup;
  children: Pick<ChildSessionScope, 'send'>;
  taskControl?: Pick<TaskControl, 'list'>;
  resumes?: AgentResumes;
};

/**
 * What `report_status` acts through: the `ChildSessionScope` that reports for the children its
 * extension owns.
 */
export type ReportStatusOptions = { children: Pick<ChildSessionScope, 'report'> };
