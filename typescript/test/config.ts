import { defineConfig } from '@trunk/config';

defineConfig({
  ci: {
    environments: ({ container, runner }) => ({
      bun: container('oven/bun:1.4.5').runner(runner.linux_x86_3vcpus).checkout(),
    }),
    jobs: ({ job, environments, runner }) => ({
      lint: job('Lint').using(environments.bun).run('bun lint'),
      tests: job('Tests').cache({ key: 'bun', paths: ['~/.bun/install/cache'] as const })
        .cache({ key: 'build', paths: ['.turbo', 'dist/cache'] }).runner(runner.linux_arm_64vcpus).run('Unit tests', 'bun test'),
      build: job('Build').run('bun run build'),
    }),
    workflows: ({ workflow, environments, jobs, parallel }) => ({
      verify: workflow('Verify').onProposed().required().using(environments.bun)
        .next(parallel(jobs.lint, jobs.tests).next(jobs.build)),
      // @ts-expect-error References are restricted to declared job keys.
      broken: workflow('Broken').onProposed().next(jobs.unknown),
      // @ts-expect-error Environment names are also inferred.
      unknown: workflow('Unknown').using(environments.missing),
      // @ts-expect-error Empty groups are not valid.
      empty: workflow('Empty').next(),
    }),
  },
});
defineConfig({ ci: {
  jobs: ({ job, runner }) => ({
    // @ts-expect-error Caches require a paths array.
    missing: job('Missing').cache({ key: 'bun' }),
    // @ts-expect-error Cache keys are strings.
    wrong: job('Wrong').cache({ key: 1, paths: ['build'] }),
    // @ts-expect-error The catalog only starts at two vCPUs.
    invalid: job('Bad').runner(runner.linux_arm_1vcpus),
  }),
  workflows: () => ({}),
} });

defineConfig({ ci: {
  environments: ({ container }) => ({
    // @ts-expect-error Caches belong to jobs only.
    invalid: container('node').cache({ key: 'bun', paths: ['cache'] }),
  }),
  jobs: () => ({}),
  workflows: () => ({}),
} });
