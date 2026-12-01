const plural = (params: { count: number; noun: string }) =>
  `${params.count} ${params.noun}${params.count === 1 ? '' : 's'}`;

/**
 * What a restart of the server cost, in words: `server restarted: 3 nodes lost, 1 approval given
 * up`. A part that is none is left out; the entry is not drawn at all when both are (the item is
 * never made then), so this is only asked about a restart that lost something.
 */
export function restartText(params: { lostNodeCount: number; approvalsGivenUp: number }): string {
  const { lostNodeCount, approvalsGivenUp } = params;
  const parts = [
    ...(lostNodeCount > 0 ? [`${plural({ count: lostNodeCount, noun: 'node' })} lost`] : []),
    ...(approvalsGivenUp > 0
      ? [`${plural({ count: approvalsGivenUp, noun: 'approval' })} given up`]
      : []),
  ];

  return `server restarted: ${parts.join(', ')}`;
}
