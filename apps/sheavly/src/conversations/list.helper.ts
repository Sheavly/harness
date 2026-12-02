import { splitArgs, requireWords } from './args.utils.js';
import { JSON_FLAG } from './conversations.constants.js';
import type { ActionParams } from './conversations.types.js';
import { renderJson, renderTable, toRow } from './list-format.utils.js';
import { selectServer } from './select-server.helper.js';
import { listStored } from './stored.helper.js';

/**
 * `list`: the server's stored conversations, newest first, as a table or, with `--json`, as one
 * line of JSON for a script. Prints nothing else, and changes nothing.
 */
export async function listConversations(params: ActionParams): Promise<void> {
  const { args, env, deps } = params;
  const { given, words } = splitArgs({ action: 'list', args, flags: [JSON_FLAG] });

  requireWords({ action: 'list', words, count: 0, what: 'no argument but --json' });

  const { server } = await selectServer({ env, findServer: deps.findServer });
  const rows = (await listStored(server)).map(toRow);

  deps.streams.out(given.has(JSON_FLAG) ? renderJson(rows) : renderTable(rows));
}
