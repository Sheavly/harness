import { AgentResumes } from './sub-agent-resumes.service.js';

/**
 * A new registry of the sub-agents that can be continued once idle. Make one for a run and give
 * it to both `createSubAgentTool` (`resumes`) and `createMessageAgentTool`, so a message reaches
 * the sub-agents `start_agent` started.
 */
export function createAgentResumes(): AgentResumes {
  return new AgentResumes();
}
