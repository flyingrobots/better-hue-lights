# Contributing

Report a bug or propose a change in the [issues](https://github.com/flyingrobots/better-hue-lights/issues). For anything larger than a fix, start there and not with a pull request, because an idea is cheaper to change than code.

## Make a change

You do not need a Hue bridge to work on most of the code, because the tests use a made-up house.

1. Set up the checkout as in [development](docs/workflows/development/README.md).
2. Write a failing test, then make it pass.
3. Update the page in `docs/` that describes the behavior, and its test plan, in the same change.
4. Run every check in [development](docs/workflows/development/README.md#run-the-checks) and open the pull request.

A pull request is easiest to review when it changes one thing and says what you saw before and after.

## Keep your house out of it

Never commit keys, a bridge ID, light or room IDs, an address on your network or a screenshot of your own house. Use made-up values such as bridge `001788FFFE123456`, host `bridge.example` and site `https://hue.example.ts.net`. The app keeps its keys and settings in `~/.config/better-hue-lights/`, outside the repository, so an ordinary commit does not include them.

Under section 5 of the [Apache License 2.0](LICENSE), what you submit for inclusion is under that license too, unless you say otherwise.
