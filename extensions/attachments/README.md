# @sheavly/attachments

Generic attachment tools: read_attachment pages through the text of a file in the conversation, attach_file brings one file from a folder the app grants into it.

`createAttachmentsExtension({ importFile })` contributes `read_attachment`, which pages through the
text of a file of the conversation (the rest of one a message cut: `attachment` is the reference,
`offset` and `length` count characters of the text as the model was shown it), and, only when the
app gives an `importFile`, `attach_file`, which brings one file from disk in as an attachment. It
is generic: no coding workspace is needed, and it holds no path logic. The app decides which
folder a run may import from by writing `importFile` (the backend gives it the confinement of
`read_file`); an app that grants none leaves the option out and `attach_file` is not offered. Its
`sheavly.json` declares the `attachments` service it requires, the one grant it holds,
`attachment:read`, and the two tools.

```ts
import { createAttachmentsExtension } from '@sheavly/attachments/attachments/attachments.helper';

const attachments = createAttachmentsExtension({
  importFile: ({ path, maxBytes, signal }) => readConfined({ path, maxBytes, signal }),
});
```

| Module         | What it holds                                                                |
| -------------- | ---------------------------------------------------------------------------- |
| `attachments/` | `createAttachmentsExtension` and `AttachmentsExtensionOptions`               |
| `attach-file/` | `attach_file` and the `FileImporter` an app implements (`attach-file.types`) |

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
