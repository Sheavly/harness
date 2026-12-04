/** What the toy workers post: a short text, or a verdict on the file that holds for it. */
export type ToyOutput = { status: 'ok'; value: string } | { status: 'verdict' };
