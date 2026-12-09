# Design

How this workspace works inside, why it is built this way, and how to extend it. Keep the README
to what it is for, its public API and an example; what goes deeper goes here, one topic per file,
each linked from the README.

## Why a generic extension

The tools are not coding's: a run with no workspace has attachments too. So they live in their own
generic extension (`@sheavly/attachments`, composed by the app for every run) and read the
conversation only through run services, like any extension.

## `read_attachment`

It reads through the `attachments` run service (`ATTACHMENTS`, grant `attachment:read`), which
the host builds from the conversation's own store and the run's types. The service calls the
core's `readAttachmentText`, which is the presentation's own code (the type's `toText` under the
same time limit, cap, cleaning and neutralization, the same fenced envelope, a window cut from the
cleaned text so offsets count what the model was shown), so none of that model text is reinvented
here. `length` is at most `MAX_READ_LENGTH` (24 000 characters, twice a message's share of one
file); the core holds the same cap, and a test pins that a window of the full cap comes back
whole. The service gives text only: never bytes, a record or the store. A reference that is
malformed, unknown or another conversation's gets the same fixed `not found`, so the answer is no
existence oracle; an image (which the model already sees natively) or any type with no text form
gets a fixed message; the run's abort stops the read.

## `attach_file`

The file comes back as an inline tool attachment (`ToolOutput.attachments`), which the loop
checks with the run's type for the media type and stores: the tool needs no write grant, and the
declared type is never trusted. The media type is a guess from the extension
(`MEDIA_TYPES_BY_EXTENSION`), used only when `attachments.takes(mediaType)` says the run takes it;
otherwise the tool refuses before anything is read.

Reading the file is the app's `importFile` option (`FileImporter`). It is an option, not a run
service, because the confinement (the workspace, its working root, `.env` and `.git` guards, links
and pipes refused) is coding code and a generic extension cannot depend on it, and because which
folder a run may import from is the app's choice, as `workspaceRoot` is for coding. Without it the
tool is not contributed. The backend implements it with `importConfinedFile`
(`@sheavly/coding/files/file-import.helper`), which resolves the path exactly as `read_file` does
and caps the size at `MAX_ATTACHMENT_BYTES`. A path outside what the importer grants is refused,
never asked about: nothing here requests approval.

Neither tool is shared with sub-agents: that takes the `sub-agents` service and a dependency on
`agents`, which this extension does not need yet. A sub-agent can still be handed files of the
conversation: `start_agent` (in `agents`) takes `attachments`, references the main agent reads as
the `attachment=<id>` the core prints beside every file it shows, looked up through this run
service's `describe`, and they ride on the sub-agent's first message. What a sub-agent still cannot
do is open a file by itself (`attach_file`) or page through one's text (`read_attachment`): a long
document it was handed arrives as the first window the message shows, with its reference, and the
parent is the one that reads on.
