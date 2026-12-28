export function LeaderboardMovementColorPolish() {
  return (
    <style jsx global>{`
      /*
       * Rank movement keeps a consistent global meaning across locales:
       * upward movement is green, downward movement is red, and a new entry is
       * neutral white. The arrow/text labels remain the primary cue, so color
       * never becomes the only way to understand the state.
       */
      .leaderboardPage .rankMovement.up {
        color:var(--gx-gold-text) !important;
      }

      .leaderboardPage .rankMovement.down {
        color:var(--gx-bad) !important;
      }

      .leaderboardPage .rankMovement.new {
        color:var(--gx-ink) !important;
      }
    `}</style>
  );
}
