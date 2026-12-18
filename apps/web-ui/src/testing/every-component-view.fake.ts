import { coreSamples } from '@sheavly/ui-runtime/testing/core-samples.fake';

/**
 * The tree of one view that holds every one of the 16 core components, with a `log` bound to the
 * output of node `svc` as well as the one with its lines inline: the stack holds the other 15
 * samples in the order of the spec, and the button's id is its own so the `confirm` can hold the
 * sample's. Plain JSON, as an extension writes it.
 */
export function everyComponentRoot(): Record<string, unknown> {
  const samples = coreSamples();
  const bound = {
    type: 'log',
    id: 'followed',
    title: 'Followed',
    source: { kind: 'node-output', node: 'svc' },
  };

  return {
    type: 'stack',
    id: 'every',
    children: [
      samples.section,
      samples.divider,
      samples.text,
      samples.code,
      samples.list,
      samples.table,
      samples.kv,
      samples.progress,
      samples.link,
      samples.image,
      samples.log,
      bound,
      { ...samples.button, id: 'plain-go' },
      samples.form,
      samples.choice,
      samples.confirm,
    ],
  };
}
