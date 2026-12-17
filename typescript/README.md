# Trunk CI for TypeScript

[Install `@trunk/config`](../README.md) and save this example as `trunk.config.ts` at the repository root.

```ts
import { defineConfig } from '@trunk/config';

export default defineConfig({
  ci: {
    environments: ({ container, runner }) => ({
      node: container('node:24')
        .runner(runner.linux_x86_4vcpus),
    }),
    jobs: ({ job }) => ({
      greet: job('Greet')
        .run('Say hello', 'echo "Hello from Trunk CI"'),
    }),
    workflows: ({ workflow, environments, jobs }) => ({
      hello: workflow('Hello world')
        .onProposed()
        .using(environments.node)
        .next(jobs.greet),
    }),
  },
});
```

Run `trunk ci validate` in a signed-in Trunk checkout. Commit the configuration and dependency files, then run `trunk submit`. Open **Hello world** in the Change’s Checks to see the greeting.

[Build a parallel workflow](https://trunk.dev/docs/ci#dependencies) · [Configuration reference](https://trunk.dev/docs/ci#configuration)
