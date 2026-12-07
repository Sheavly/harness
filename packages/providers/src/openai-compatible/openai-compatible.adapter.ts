import { z } from 'zod';
import { defineAdapter } from '@sheavly/core/adapter/adapter.utils';
import { baseUrlSchema, requestPolicySchema } from '../http/adapter-config.validator.js';
import { FIELD_KIND } from '../http/http.constants.js';
import { createResponsesProvider } from '../responses/responses.helper.js';
import { isWebAddress } from './base-url.utils.js';
import { effortFor } from './effort.utils.js';
import { EFFORT_HANDLINGS, LOCAL_BASE_URL } from './openai-compatible.constants.js';

/**
 * A model served from your own machine or network over the OpenAI Responses API: llama.cpp's
 * `llama-server`, vLLM, LM Studio. The key is optional because a local server usually has
 * none. Reasoning replay and explicit caching are off: they need OpenAI-only request fields.
 */
export const openaiCompatibleAdapter = defineAdapter({
  kind: 'openai-compatible',
  description: 'Local or self-hosted server (OpenAI Responses API: llama.cpp, vLLM, LM Studio)',
  remoteField: 'model',
  configSchema: z.object({
    baseUrl: baseUrlSchema
      .refine(isWebAddress, 'Use an http or https address without a user name or password')
      .default(LOCAL_BASE_URL)
      .meta({
        title: 'Server address',
        description: 'The server’s /v1 address, for example http://127.0.0.1:8080/v1',
      }),
    model: z.string().min(1).meta({
      title: 'Model',
      description: 'The name the server knows the model by (llama-server accepts any name)',
    }),
    apiKey: z
      .string()
      .min(1)
      .optional()
      .meta({
        [FIELD_KIND.secret]: true,
        optional: true,
        title: 'API key',
        description: 'Only if the server requires one; leave empty for a local server.',
      }),
    effort: z.enum(EFFORT_HANDLINGS).default('standard').meta({
      title: 'Reasoning effort',
      description:
        'standard: send the effort as chosen. no-high: the server refuses "high" (Prism Bonsai), so it is sent as xhigh. off: send none.',
    }),
    request: requestPolicySchema,
  }),
  create: ({ config, deps }) => {
    const provider = createResponsesProvider({
      endpoint: {
        baseUrl: config.baseUrl,
        model: config.model,
        headers: config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {},
      },
      reasoning: false,
      explicitCache: false,
      typedMessages: true,
      request: config.request,
      fetch: deps.fetch,
      onReplayDropped: deps.onReplayDropped,
    });

    return {
      stream: (request) =>
        provider.stream({
          ...request,
          effort: effortFor({ effort: request.effort, handling: config.effort }),
        }),
    };
  },
});
