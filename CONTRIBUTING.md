# Contributing to DiceWarsJS

Fork the repository, clone your fork and [run the game locally](README.md#run-locally). Branch from `master`, for example `feat/tournament-brackets` or `fix/dice-overflow`. Use [conventional commits](https://www.conventionalcommits.org/), such as `fix: count reinforcements after a capture`. Explain the change and its tests in the pull request template.

## Quality checks

Use relative imports. Keep the engine free of browser APIs and use the supplied seeded random stream for game decisions. The [architecture guide](docs/ARCHITECTURE.md) describes the boundaries between layers.

Husky runs lint-staged on commit. [ESLint](eslint.config.js) checks code quality and [Prettier](.prettierrc.cjs) owns formatting. Use `npm run lint:fix` and `npm run format` for automatic fixes. The lint command in [package.json](package.json) sets the warning cap.

```bash
npm run format:check
npm run lint
npm run build            # npm run preview serves the production build
npm test
npm run test:coverage
npm run test:benchmark
```

See [testing](docs/TESTING.md) for targeted runs and manual checks, and [continuous integration](docs/CI_CD.md) for smoke tests and deployment.

## Submit a bot to the online arena

Follow the [submission guide](community-bots/README.md#submit-your-bot) to register
your bot and run the same validation as CI. The [Bot Guide](docs/BOT_GUIDE.md)
explains the input, legal moves and how to benchmark against the built-in bots.

## Getting Help

- Open an issue for bugs or questions
- Check existing issues and docs before asking
- Be specific about what you've tried and what went wrong

## Code of Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). Please be respectful and constructive.
