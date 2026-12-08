# @sheavly/image-scale

Attachment fitter that scales an oversized image, or cuts a very tall one into tiles, in an isolated worker thread.

`createImageScaleExtension()` contributes one attachment fitter, `image-scale.sharp`, for PNG, JPEG
and WebP. When an image has a side longer than the model in use takes
(`Provider.nativeLimits.maxImageSide`), the core asks it for files that fit instead of refusing
the image: an image that shrinks to at least half its size is scaled whole; a longer one, such as a
full-page screenshot, is cut along its long side into at most 8 overlapping tiles, since scaling a
page to a fraction of its height makes its text unreadable. The same fitter serves a tool's image, a
prompt's file and an upload, because all of them pass the core's ingest. It reads the header and
makes the plan in the main thread and decodes in a `worker_thread` of the process's pool, with a
heap limit, a pixel cap and a deadline. It needs no service, grant, tool or setting. Its one
third-party dependency is [`sharp`](https://sharp.pixelplumbing.com) (Apache-2.0, over libvips,
LGPL-3.0, as prebuilt binaries), pinned exactly; the design records why and what it costs.

Worker threads bound the cost of a decode but are **not a sandbox**; the design says what that
means. A server passes the process's ONE `WorkerPool` (`@sheavly/worker-pool`), shared with the
readers of other formats, so the workers that handle hostile files are at most the pool's. With no
`pool` the extension makes its own and closes it when the run ends:

```ts
import { createImageScaleExtension } from '@sheavly/image-scale/image-scale/image-scale.helper';

const extensions = [createImageScaleExtension({ pool })]; // once per process, over its one pool
const standalone = [createImageScaleExtension()];
```

| Module         | What it holds                                                                                                                                                                                                                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image-scale/` | `createImageScaleExtension`: the extension that contributes `image-scale.sharp`; `imageScaleFitter`: the fitter over a pool (header, plan, job, account); `planImage`: the pure decision to scale or tile; `image-scale-worker.helper`: the worker's entry, started by the pool and never imported by code |

## Docs

- [Design](docs/design.md): why scale or tile, the dependency decision, the threat model, the limits, and what is deliberately not done.
