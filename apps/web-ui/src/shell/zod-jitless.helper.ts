import { z } from 'zod';

// Zod compiles its object parsers with `new Function`, which the page's policy refuses: zod catches
// the refusal, but the browser reports it as a violation and logs an error on every load. This
// module is the first import of the entry point so the setting is made before any schema is built
// (zod reads it when a schema is created); the parsers then run without generated code.
z.config({ jitless: true });
