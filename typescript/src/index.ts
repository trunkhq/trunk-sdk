// The same closed set is exposed at runtime and in editor completions.
type Cpu = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16
  | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32
  | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48
  | 49 | 50 | 51 | 52 | 53 | 54 | 55 | 56 | 57 | 58 | 59 | 60 | 61 | 62 | 63 | 64;
type Runner = `linux_${'x86' | 'arm'}_${Cpu}vcpus`;
type Catalog = { readonly [K in Runner]: K };
const runner: Catalog = Object.freeze(Object.fromEntries(
  ['x86', 'arm'].flatMap(arch => Array.from({ length: 63 }, (_, i) => {
    const id = `linux_${arch}_${i + 2}vcpus`;
    return [id, id];
  })),
)) as Catalog;

function text(value: string, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

type Variables = Record<string, string>;
type Options = { environmentVariables?: Variables; workingDirectory?: string };
type Step = Options & { name: string } & (
  { kind: 'checkout' } | { kind: 'run'; command: string }
);
type Settings = Options & { runner?: Runner; steps: Step[] };

class Steps {
  #settings: Settings = { steps: [] };

  static read(value: Steps): Settings {
    return value.#settings;
  }

  runner(id: Runner): this {
    if (!Object.hasOwn(runner, id)) throw new Error('Unknown runner');
    this.#settings.runner = id;
    return this;
  }

  environmentVariables(values: Variables): this {
    this.#settings.environmentVariables = { ...this.#settings.environmentVariables, ...values };
    return this;
  }

  workingDirectory(path: string): this {
    this.#settings.workingDirectory = text(path, 'working directory');
    return this;
  }

  checkout(name = 'Checkout'): this {
    this.#settings.steps.push({ kind: 'checkout', name: text(name, 'checkout name') });
    return this;
  }

  run(command: string): this;
  run(name: string, command: string, options?: Options): this;
  run(name: string, command = name, options: Options = {}): this {
    this.#settings.steps.push({
      ...options, kind: 'run', name: text(name, 'step name'), command: text(command, 'command'),
    });
    return this;
  }
}

class Environment extends Steps {
  constructor(readonly image: string) {
    super();
    text(image, 'image');
  }
}

type JobCache = { key: string; paths: readonly string[] };

function cacheString(value: string, field: string): string {
  if (typeof value !== 'string' || !value || /[\0\ud800-\udfff]/u.test(value)) {
    throw new Error(`Invalid cache ${field}`);
  }
  return value;
}

class Job extends Steps {
  #caches: JobCache[] = [];

  static caches(job: Job): JobCache[] {
    return job.#caches.map(({ key, paths }) => ({ key, paths: [...paths] }));
  }

  cache(declaration: JobCache): this {
    if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)
      || !Object.hasOwn(declaration, 'key') || !Object.hasOwn(declaration, 'paths')
      || Object.keys(declaration).length !== 2) throw new Error('Invalid cache declaration');
    const { key, paths } = declaration;
    if (this.#caches.length >= 4) throw new Error('Expected at most four caches per job');
    if (this.#caches.some(cache => cache.key === key)) throw new Error('Duplicate cache key');
    if (!Array.isArray(paths) || !paths.length) throw new Error('Expected cache paths');
    // Keep exact strings. The runner resolves paths against the actual container roots.
    this.#caches.push({
      key: cacheString(key, 'key'),
      paths: Array.from(paths, path => cacheString(path, 'path')),
    });
    return this;
  }

  environment?: Environment;
  constructor(readonly name: string) {
    super();
    text(name, 'job name');
  }
  using(environment: Environment): this {
    this.environment = environment;
    return this;
  }
}

type Stages = [Branch, ...Branch[]][];
class Branch {
  constructor(readonly stages: Stages, readonly id?: string) {}
  next(...branches: [Branch, ...Branch[]]): Branch {
    return new Branch([...this.stages, branches], this.id);
  }
}

type Trigger = 'proposed' | 'landed' | 'cleanup';
type State = 'draft' | 'open';
class Workflow {
  readonly triggers: Trigger[] = [];
  readonly services: string[] = [];
  readonly stages: Stages = [];
  state?: State;
  environment?: Environment;
  isRequired = false;

  constructor(readonly name: string) { text(name, 'workflow name'); }

  private on(trigger: Trigger): this {
    if (this.triggers.includes(trigger)) throw new Error('Duplicate trigger');
    this.triggers.push(trigger);
    return this;
  }

  onProposed(): this { return this.on('proposed'); }
  onLanded(): this { return this.on('landed'); }
  onCleanup(): this { return this.on('cleanup'); }

  private only(state: State): this {
    if (this.state) throw new Error('Only one state filter is allowed');
    this.state = state;
    return this;
  }

  onlyDraft(): this { return this.only('draft'); }
  onlyOpen(): this { return this.only('open'); }

  service(name: string): this {
    this.services.push(text(name, 'service'));
    return this;
  }

  required(): this { this.isRequired = true; return this; }

  using(environment: Environment): this {
    this.environment = environment;
    return this;
  }

  next(...branches: [Branch, ...Branch[]]): this {
    this.stages.push(branches);
    return this;
  }
}

interface JobPlan extends Options {
  caches?: JobCache[];
  name: string;
  image: string;
  runner: Runner;
  needs: string[];
  steps: Step[];
}

function resolveJob(job: Job, workflow: Workflow, needs: string[]): JobPlan {
  const environment = job.environment ?? workflow.environment;
  if (!environment) throw new Error(`Missing environment for ${job.name}`);
  const base = Steps.read(environment);
  const local = Steps.read(job);
  const runner = local.runner ?? base.runner;
  if (!runner) throw new Error(`Missing runner for ${job.name}`);
  // A job's working directory applies only after the environment has been prepared.
  const steps = [...base.steps, ...local.steps.map(step => ({
    ...step, workingDirectory: step.workingDirectory ?? local.workingDirectory ?? base.workingDirectory,
  }))];
  const caches = Job.caches(job);
  if (!steps.length) throw new Error(`Missing steps for ${job.name}`);
  return {
    name: job.name, image: environment.image, runner, needs, steps,
    ...(caches.length ? { caches } : {}),
    workingDirectory: base.workingDirectory,
    environmentVariables: { ...base.environmentVariables, ...local.environmentVariables },
  };
}

function resolveWorkflow(workflow: Workflow, jobs: Record<string, Job>) {
  if (!workflow.triggers.length) throw new Error('Missing workflow trigger');
  if (workflow.state && !workflow.triggers.includes('proposed')) {
    throw new Error('State filters require onProposed()');
  }
  const resolved = new Map<string, JobPlan>();
  // Sibling branches inherit the same dependencies. Only their terminal jobs
  // become prerequisites of the following stage.
  function visit(stages: Stages, parents: string[]): string[] {
    for (const stage of stages) {
      if (!stage.length) throw new Error('Empty execution group');
      parents = stage.flatMap(branch => {
        if (!(branch instanceof Branch)) throw new Error('Unknown job reference');
        const id = branch.id;
        if (id === undefined) return visit(branch.stages, parents);
        if (!Object.hasOwn(jobs, id)) throw new Error(`Unknown job: ${id}`);
        if (resolved.has(id)) throw new Error(`Duplicate job: ${id}`);
        resolved.set(id, resolveJob(jobs[id], workflow, parents));
        return visit(branch.stages, [id]);
      });
    }
    return parents;
  }
  visit(workflow.stages, []);
  if (!resolved.size) throw new Error('Missing workflow jobs');
  return {
    name: workflow.name, triggers: workflow.triggers, state: workflow.state,
    required: workflow.isRequired, services: workflow.services, jobs: Object.fromEntries(resolved),
  };
}

type Entries<T> = Record<string, T>;
type References<J> = { readonly [K in keyof J]: Branch };

interface Definition<E extends Entries<Environment>, J extends Entries<Job>> {
  environments?: (context: { container: (image: string) => Environment; runner: Catalog }) => E;
  jobs: (context: { job: (name: string) => Job; environments: E; runner: Catalog }) => J;
  workflows: (context: {
    workflow: (name: string) => Workflow;
    environments: E;
    jobs: References<J>;
    parallel: (...branches: [Branch, ...Branch[]]) => Branch;
  }) => Entries<Workflow>;
}

type Configuration = { ci?: { workflows: Entries<ReturnType<typeof resolveWorkflow>> } };

export function defineConfig<E extends Entries<Environment> = {}, J extends Entries<Job> = {}>(
  definition: { ci?: Definition<E, J> },
): Configuration {
  const { ci } = definition;
  if (!ci) return {};
  const environments = ci.environments?.({ container: image => new Environment(image), runner }) ?? {} as E;
  const jobs = ci.jobs({ job: name => new Job(name), environments, runner });
  const refs = Object.fromEntries(Object.keys(jobs).map(id => [id, new Branch([], text(id, 'job ID'))]));
  const workflows = ci.workflows({
    workflow: name => new Workflow(name),
    environments,
    jobs: refs as References<J>,
    parallel: (...branches) => new Branch([branches]),
  });
  if (!Object.keys(workflows).length) throw new Error('Missing workflows');
  return { ci: { workflows: Object.fromEntries(Object.entries(workflows).map(([id, workflow]) =>
    [text(id, 'workflow ID'), resolveWorkflow(workflow, jobs)],
  )) } };
}
