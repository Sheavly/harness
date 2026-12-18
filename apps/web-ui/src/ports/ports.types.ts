import type { createClient } from '@sheavly/client/client/client.helper';

/** The client a page reaches the backend with: a gateway client, or the fake of a test. */
export type WebClient = ReturnType<typeof createClient>;
