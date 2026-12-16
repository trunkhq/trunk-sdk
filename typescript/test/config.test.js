import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defineConfig } from '@trunk/config';

function plan(verify) {
  return defineConfig({ ci: {
    environments: ({ container, runner }) => ({
      base: container('node:24').runner(runner.linux_x86_3vcpus)
        .environmentVariables({ CI: 'true', MODE: 'base' }).checkout(),
      tiny: container('alpine:3').runner(runner.linux_arm_2vcpus),
      missing: container('node:24'),
    }),
    jobs: ({ job, environments, runner }) => ({
      lint: job('Lint').run('lint'),
      typecheck: job('Types').run('check'),
      tests: job('Tests').runner(runner.linux_arm_8vcpus)
        .environmentVariables({ MODE: 'test' })
        .run('Test', 'run-tests', { environmentVariables: { MODE: 'step' } }),
      build: job('Build').using(environments.tiny).run('build'),
      integration: job('Integration').run('integration'),
      deploy: job('Deploy').run('deploy'),
    }),
    workflows: ({ workflow, environments, jobs, parallel }) => ({
      verify: verify(workflow('Verify').using(environments.base), jobs, parallel, environments),
      other: workflow('Other').onLanded().using(environments.base).next(jobs.lint),
    }),
  } }).ci.workflows;
}

test('nested sequences wait on branch endpoints, not unrelated siblings', () => {
  const { verify, other } = plan((flow, j, parallel) => flow.onProposed().onLanded()
    .onlyOpen().service('api').service('web').required()
    .next(j.lint, parallel(j.typecheck, j.tests).next(j.build).next(j.integration))
    .next(j.deploy));
  assert.deepEqual(verify.triggers, ['proposed', 'landed']);
  assert.deepEqual(verify.services, ['api', 'web']);
  assert.equal(verify.state, 'open');
  assert.equal(verify.required, true);
  assert.equal(other.required, false);
  assert.deepEqual(other.jobs.lint.needs, []);
  assert.deepEqual(Object.fromEntries(Object.entries(verify.jobs).map(([id, job]) => [id, job.needs])), {
    lint: [], typecheck: [], tests: [], build: ['typecheck', 'tests'],
    integration: ['build'], deploy: ['lint', 'integration'],
  });
});

test('runner and environment overrides, named and unnamed steps', () => {
  const { jobs } = plan((flow, j) => flow.onProposed().onlyDraft()
    .next(j.lint.next(j.tests), j.build)).verify;
  assert.equal(jobs.lint.runner, 'linux_x86_3vcpus');
  assert.equal(jobs.lint.steps[1].name, 'lint');
  assert.equal(jobs.build.image, 'alpine:3');
  assert.equal(jobs.build.runner, 'linux_arm_2vcpus');
  assert.equal(jobs.tests.runner, 'linux_arm_8vcpus');
  assert.deepEqual(jobs.tests.environmentVariables, { CI: 'true', MODE: 'test' });
  assert.deepEqual(jobs.tests.steps.map(s => s.name), ['Checkout', 'Test']);
  assert.equal(jobs.tests.steps[1].environmentVariables.MODE, 'step');
  assert.deepEqual(jobs.tests.needs, ['lint']);
});

test('invalid plans fail before a result is returned', () => {
  assert.throws(() => plan((w, j) => w.onCleanup().onlyOpen().next(j.lint)), /onProposed/);
  assert.throws(() => plan(w => w.onProposed().onProposed()), /Duplicate trigger/);
  assert.throws(() => plan(w => w.onlyDraft().onlyOpen()), /state filter/);
  assert.throws(() => plan((w, j) => w.onLanded().next(j.lint.next(j.lint))), /Duplicate job/);
  assert.throws(() => plan((w, j) => w.onLanded().next(j.bad)), /Unknown job/);
  assert.throws(() => plan(w => w.onLanded().next()), /Empty execution group/);
  assert.throws(() => plan((w, j, _, e) => w.onLanded().using(e.missing).next(j.lint)), /Missing runner/);
});

test('catalog has exactly 126 stable identities and no implicit CI', () => {
  assert.deepEqual(defineConfig({}), {});
  defineConfig({ ci: {
    jobs: ({ runner, job }) => {
      assert.equal(Object.keys(runner).length, 126);
      for (const [id, value] of Object.entries(runner)) assert.equal(value, id);
      assert.throws(() => job('Invalid').runner('linux_x86_65vcpus'), /Unknown runner/);
      return { test: job('Test').run('true') };
    },
    environments: ({ container, runner }) => ({ base: container('node').runner(runner.linux_x86_4vcpus) }),
    workflows: ({ workflow, environments, jobs }) => ({
      test: workflow('Test').onProposed().using(environments.base).next(jobs.test),
    }),
  } });
});

test('job working directories do not redirect environment setup', () => {
  const config = defineConfig({ ci: {
    environments: ({ container, runner }) => ({
      base: container('node').runner(runner.linux_arm_4vcpus).checkout().run('npm ci'),
    }),
    jobs: ({ job }) => ({
      test: job('Test').workingDirectory('apps/api').run('npm test')
        .run('Extra', 'npm test', { workingDirectory: 'apps/web' }),
    }),
    workflows: ({ workflow, environments, jobs }) => ({
      verify: workflow('Verify').onProposed().using(environments.base).next(jobs.test),
    }),
  } });
  assert.deepEqual(config.ci.workflows.verify.jobs.test.steps.map(step => step.workingDirectory),
    [undefined, undefined, 'apps/api', 'apps/web']);
});

test('job caches survive environment inheritance and reuse without leaking to other jobs', () => {
  const paths = ['.turbo', 'dist/cache', '/var/tmp/objects'];
  const build = { key: 'build', paths };
  const { verify, other } = defineConfig({ ci: {
    environments: ({ container, runner }) => ({
      base: container('node').runner(runner.linux_x86_3vcpus).checkout().run('npm ci'),
      tiny: container('alpine').runner(runner.linux_arm_2vcpus),
    }),
    jobs: ({ job, environments }) => ({
      tests: job('Tests').cache({ key: 'bun', paths: ['~/.bun/install/cache'] })
        .workingDirectory('apps/api').cache(build).run('bun test'),
      local: job('Local').cache(build).using(environments.tiny).run('build'),
      plain: job('Plain').run('lint'),
    }),
    workflows: ({ workflow, environments, jobs }) => {
      paths.push('unrelated');
      return {
        verify: workflow('Verify').onProposed().using(environments.base)
          .next(jobs.tests, jobs.local, jobs.plain),
        other: workflow('Other').onLanded().using(environments.tiny).next(jobs.tests),
      };
    },
  } }).ci.workflows;
  const expected = { key: 'build', paths: ['.turbo', 'dist/cache', '/var/tmp/objects'] };
  assert.deepEqual(verify.jobs.tests.caches, [
    { key: 'bun', paths: ['~/.bun/install/cache'] }, expected,
  ]);
  assert.deepEqual(verify.jobs.tests.steps.map(step => step.name), ['Checkout', 'npm ci', 'bun test']);
  assert.deepEqual(verify.jobs.local.caches, [expected]);
  assert.equal(verify.jobs.local.image, 'alpine');
  assert.equal(Object.hasOwn(verify.jobs.plain, 'caches'), false);
  assert.deepEqual(other.jobs.tests.caches, verify.jobs.tests.caches);
  assert.notEqual(other.jobs.tests.caches[0].paths, verify.jobs.tests.caches[0].paths);
});

test('each job accepts four exact keys and rejects malformed cache declarations', () => {
  defineConfig({ ci: {
    environments: ({ container, runner }) => ({
      base: container('node').runner(runner.linux_arm_2vcpus),
    }),
    jobs: ({ job }) => {
      const tests = job('Tests');
      for (const bad of [null, {}, { key: '', paths: ['x'] }, { key: 'x', paths: [] },
        { key: 'x', paths: 'x' }, { key: 'x', paths: [''] }, { key: 'x', paths: [1] },
        { key: 'x', paths: ['x'], extra: true }, { key: 'a\0b', paths: ['x'] }]) {
        assert.throws(() => tests.cache(bad), /cache/);
      }
      tests.cache({ key: 'a', paths: ['a'] });
      assert.throws(() => tests.cache({ key: 'a', paths: ['different'] }), /Duplicate cache key/);
      for (const key of ['A', 'a ', '📦']) tests.cache({ key, paths: [key] });
      assert.throws(() => tests.cache({ key: 'fifth', paths: ['x'] }), /four caches/);
      return { tests: tests.run('test') };
    },
    workflows: ({ workflow, environments, jobs }) => ({
      verify: workflow('Verify').onCleanup().using(environments.base).next(jobs.tests),
    }),
  } });
});
