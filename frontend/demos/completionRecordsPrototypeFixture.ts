// Throwaway fixture for the #169 Completion Records UI prototype.
// Synthetic user IDs mirror the issue examples (2026 vs ^2026).

export type PrototypeCompletionCell =
  | { state: 'recorded', completedAt: string }
  | { state: 'notRecorded' }

export type PrototypeCompletionMatrix = {
  courseRunId: string
  labIds: string[]
  rows: Array<{
    userId: string
    cells: PrototypeCompletionCell[]
  }>
}

export const prototypeDefaultExpression = '^2026'

const labIds = ['affine', 'caesar', 'vigenere', 'xor']

const roundSecond = '2026-10-02T09:15:30Z'

const row = (
  userId: string,
  times: Partial<Record<(typeof labIds)[number], string>>,
): PrototypeCompletionMatrix['rows'][number] => ({
  userId,
  cells: labIds.map((labId) => {
    const completedAt = times[labId]
    return completedAt === undefined
      ? { state: 'notRecorded' }
      : { state: 'recorded', completedAt }
  }),
})

export const prototypeMatrix: PrototypeCompletionMatrix = {
  courseRunId: 'spring-2026',
  labIds,
  rows: [
    // Outside ^2026: overall first finisher for affine and caesar.
    row('ext-18000001', {
      affine: '2026-10-01T08:15:30Z',
      caesar: '2026-10-03T09:00:00Z',
    }),
    // Inside ^2026: tied earliest for affine with 2026-grace.
    row('2026-ada', {
      affine: roundSecond,
      caesar: '2026-10-06T11:20:00Z',
      vigenere: '2026-10-04T14:00:00Z',
    }),
    // Inside ^2026: tied earliest for affine; earliest for xor after filtering.
    row('2026-grace', {
      affine: roundSecond,
      caesar: '2026-10-05T10:00:00Z',
      xor: '2026-10-05T12:00:00Z',
    }),
    // Inside ^2026: earliest for caesar (different first finisher for another Lab).
    row('2026-linus', {
      affine: '2026-10-05T08:00:00Z',
      caesar: '2026-10-04T10:00:00Z',
      vigenere: '2026-10-05T14:00:00Z',
    }),
    // Matches substring 2026 but not ^2026: overall earliest for xor; last for affine.
    row('ext-18002026', {
      affine: '2026-10-07T09:00:00Z',
      caesar: '2026-10-07T10:00:00Z',
      xor: '2026-10-01T12:00:00Z',
    }),
  ],
}
