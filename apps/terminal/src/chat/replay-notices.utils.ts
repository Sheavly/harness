const earlier = (params: { count: number; noun: string }) =>
  `${params.count} earlier ${params.noun}${params.count === 1 ? '' : 's'} not shown`;

/**
 * The lines that say what a replay leaves out, to print before it: the entries of a history over
 * what one request reads (`N earlier items not shown`, `notShown` when the replay is cut) and the
 * main agents of a conversation reopened more often than one request names (`N earlier sessions
 * not shown`). None for a whole history.
 */
export function earlierNotices(params: {
  notShown: number | undefined;
  earlierMainAgents: number;
}): string[] {
  const { notShown = 0, earlierMainAgents } = params;

  return [
    ...(notShown > 0 ? [earlier({ count: notShown, noun: 'item' })] : []),
    ...(earlierMainAgents > 0 ? [earlier({ count: earlierMainAgents, noun: 'session' })] : []),
  ];
}
