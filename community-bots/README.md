# Community bots

Active bots play in the [daily tournament](../.github/workflows/tournament.yml)
and appear under **Custom → Community** in the game.
See the [leaderboard](https://dicewars.cc/) for results.

## Submit your bot

1. In your fork, add `community-bots/<your-username>/my-bot.js`. Start from
   [one of the seed bots](bigintersmind/) or a [simpler example](../bots/).
   The file is a function body. Read [`state`](../docs/BOT_GUIDE.md#botstate-reference)
   and return `{ from, to }` to attack or `null` to pass. Use `state.random()`
   for reproducible decisions.
2. Add one entry to [registry.json](registry.json). The file path is relative
   to this directory. Use a unique ID and a unique name for each author's bot.
   Set `active` to `false` to keep it out of the picker and tournament.

   ```json
   {
     "id": "<your-username>/my-bot",
     "name": "My Bot",
     "author": "<your-username>",
     "file": "<your-username>/my-bot.js",
     "description": "One line on your strategy",
     "submittedAt": "2026-01-01T00:00:00Z",
     "active": true
   }
   ```

3. Run `npm run validate-community-bots` from the project root and open a pull request.

Validation and tournament matches give each decision one second. Use only standard
JavaScript built-ins. File, network and Node.js APIs are outside the bot interface.

CI runs submissions in a read-only job with no secrets. A separate job posts
the [validation results](../docs/CI_CD.md#other-workflows). A maintainer reviews
the code before merging it into the game.
