# Design

How this workspace works inside, why it is built this way, and how to extend it. Keep the README
to what it is for, its public API and an example; what goes deeper goes here, one topic per file,
each linked from the README.

## Why a fitter, and why scale or tile

A model API refuses an image with a side past its limit (Anthropic: 2000 pixels once a request holds many images), and one refused
image in history fails every later request. The core therefore refuses such an image when it is
kept, and an extension that can do better contributes a fitter: the core hands it the bytes and the
limit, and keeps what it returns (see `@sheavly/core`, attachments). The scaler lives here because
the core decodes no images and a native decoder belongs to an extension.

A page of 1280x30058 shrunk to fit 2000 pixels is 85 pixels wide: unreadable. So `planImage` scales
when the image keeps at least half its size and otherwise cuts it along its long side into tiles of
the limit's size, each overlapping the next by 5% (at least 16 pixels) so a line of text cut by one
edge is whole in the next. At most 8 tiles are made, the most the core accepts; a longer page is
scaled down first so its tiles cover it. The plan is a pure function, tested alone.

## Where each step runs

The main thread reads the header (core's `readImageHeader`, which decodes nothing), refuses what it
cannot plan, and makes the plan. The worker decodes ONCE, checks that the file decodes to the size
its header declared (a header that lies is a file the plan was not made for), does exactly what the
plan says and posts the encoded files. The worker file imports no file of this package: Node
resolves a worker's imports itself, so everything arrives in `workerData`, and a test pins that it
imports only `node:worker_threads` and `sharp`. Each file is written in the media type it came in,
with no metadata (no EXIF, no profile), the orientation applied, one frame of an animated WebP. A
page is scaled once and cut as raw pixels, so each tile is encoded once and a JPEG or WebP is not
compressed twice.

**Orientation.** A JPEG or WebP may say in its EXIF that it is shown turned a quarter (orientations
5 to 8), which swaps its sides, and the header read by the parent does not show that. So the parent
makes two plans, for the stored sides and for the swapped ones, and the worker picks by the
orientation it reads when it decodes and says which it used, so the file is scaled as it is shown and
never squashed into the size it is stored at.

The core does not trust the result: it reads every returned file's header, holds it to the limit,
the count and the bytes of a message, and copies it before it is stored.

## The dependency: sharp

`sharp` 0.35.6, pinned exactly like `unpdf` in `pdf`. It is Apache-2.0 and calls libvips
(LGPL-3.0), shipped as prebuilt binaries in per-platform packages (`@img/sharp-*`), linked
dynamically; the LGPL asks nothing of this code, and the notice of the binary is in the package.
The repository's license check allows only permissive licenses, so `sharp` is a reviewed exception:
`scripts/licenses.mjs` lets `LGPL-3.0-or-later`, and only that, through for the `@img/sharp-*`
platform packages by exact name, and a test pins that nothing else of it is allowed. Anyone who
distributes this repository's builds with those binaries bundled owes the LGPL's terms for libvips
(its notice and the user's ability to replace the library), which a deployment must check for its own
case.
`npm audit` reported no vulnerability when it was added. Alternatives were pure-JavaScript decoders
(slow, and a pure decoder of hostile bytes in the event loop's own memory), or the platform's tools
(not present everywhere). What it costs: native code parses hostile bytes. libvips is widely fuzzed
and the format decoders it uses (libpng, libjpeg-turbo, libwebp) have had memory-safety
vulnerabilities, so a vulnerable binary is a real risk, and updating `sharp` is how it is fixed.

## Threat model and limits

A file is hostile: it may declare a huge size in a few bytes, truncate, or exploit a decoder.

- **Pixels.** The parent refuses a header past `IMAGE_SCALE_MAX_INPUT_PIXELS` (64 million, the
  largest square a model API takes) before any decode, `sharp` is given the same `limitInputPixels`,
  and the plan holds the scaled image to `IMAGE_SCALE_MAX_OUTPUT_PIXELS` (48 million), so memory is
  bounded by the declared size, which the worker then checks. A file that declares more is refused
  with the message that says to resize or crop it.
- **Time and memory.** A job has a deadline (20 s, under the core's own 30 s) and a heap limit; the
  pool terminates the worker when either is passed or the caller aborts. `sharp` allocates its pixels
  natively, outside the heap limit: the pixel caps are what bound that. The worst case for one job is
  roughly the decoded input (4 bytes a pixel, so about 256 MB at the cap), the scaled page as raw
  pixels (about 192 MB) and the encoded tiles, so a job may hold on the order of 0.5 GB natively and
  a pool of two about a gigabyte: a deployment sets the pool's `maxWorkers` with that in mind. The
  worker turns off `sharp`'s operation cache and uses one libvips thread. What a terminated worker
  had already queued on libuv's shared threadpool may run to its end: the deadline stops the wait, not
  the native work.
- **A slow image can be sent again.** Nothing remembers an image that hit its deadline, so one that
  does can hold a pool slot for the deadline each time it is sent. The pool's queue and its wait
  bound how much that can queue; a negative cache like the PDF reader's is possible and not built.
- **A missing native binary.** `sharp` is imported only by the worker, so a platform without its
  prebuilt binary does not stop the backend from starting: the worker fails to load, the pool reports
  a failure, and the core refuses an oversized image with its fixed message. Nothing then says why;
  a deployment finds it by running the scaler's tests on the platform.
- **Concurrency.** Every job takes a slot of the process's one pool, so at most its `maxWorkers` run
  at once whatever the mix of formats, and a full queue answers busy.
- **What the worker says.** Posted data is checked once at the boundary
  (`image-scale-output.validator.ts`): a list of non-empty files in the expected media type, at most
  as many as the plan made. A failure, a crash or a timeout is no verdict on the file, and the core
  refuses the image with a fixed message that says what the sender can do.
- **Worker threads are not a sandbox.** The worker has the process's filesystem, network and
  rights, and native code that is exploited is not stopped by a heap limit. It runs with an empty
  environment and nothing printed leaves it. A production deployment that handles untrusted images
  should run the process with the least rights it can, or move this decode to a separate process
  with a seccomp or container boundary.

## Deliberately not done

- GIF and other formats: not taken. An animated image has no single frame to cut, and the core
  keeps refusing an oversized one with the limit named.
- OCR, smart cropping, or trimming white margins: the plan is geometry only.
- A cache: a fit is made once, when the file is kept, and its result is what is stored.
- A bound on the pool's queue beyond the pool's own.
