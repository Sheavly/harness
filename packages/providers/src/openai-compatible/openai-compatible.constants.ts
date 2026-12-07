/** Where llama.cpp's `llama-server` listens by default; vLLM and LM Studio use other ports. */
export const LOCAL_BASE_URL = 'http://127.0.0.1:8080/v1';

/**
 * How the reasoning effort the user picks reaches the server:
 * `standard` sends it as chosen (low, medium, high, xhigh); `no-high` is for servers that accept
 * low, medium and xhigh but refuse high (Prism's Bonsai on llama.cpp answers HTTP 500), so a
 * chosen high is sent as xhigh; `off` sends none and leaves the server's own default.
 */
export const EFFORT_HANDLINGS = ['standard', 'no-high', 'off'] as const;
