# Trunk SDK

Define CI workflows in `trunk.config.ts` with [TypeScript](./typescript/README.md). `trunk ci validate` checks workflow definitions and job dependencies without running your code.

Add the GitHub dependency to your root `package.json` and run `bun install`.

```json
{
  "devDependencies": {
    "@trunk/config": "github:trunkhq/trunk-sdk"
  }
}
```

[Run your first workflow](https://trunk.dev/docs/ci) · [Configure jobs and runners](https://trunk.dev/docs/ci#configuration)
