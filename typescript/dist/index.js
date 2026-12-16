const runner = Object.freeze(Object.fromEntries(['x86', 'arm'].flatMap(arch => Array.from({ length: 63 }, (_, i) => {
    const id = `linux_${arch}_${i + 2}vcpus`;
    return [id, id];
}))));
function text(value, field) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
        throw new Error(`Invalid ${field}`);
    }
    return value;
}
class Steps {
    #settings = { steps: [] };
    static read(value) {
        return value.#settings;
    }
    runner(id) {
        if (!Object.hasOwn(runner, id))
            throw new Error('Unknown runner');
        this.#settings.runner = id;
        return this;
    }
    environmentVariables(values) {
        this.#settings.environmentVariables = { ...this.#settings.environmentVariables, ...values };
        return this;
    }
    workingDirectory(path) {
        this.#settings.workingDirectory = text(path, 'working directory');
        return this;
    }
    checkout(name = 'Checkout') {
        this.#settings.steps.push({ kind: 'checkout', name: text(name, 'checkout name') });
        return this;
    }
    run(name, command = name, options = {}) {
        this.#settings.steps.push({
            ...options, kind: 'run', name: text(name, 'step name'), command: text(command, 'command'),
        });
        return this;
    }
}
class Environment extends Steps {
    image;
    constructor(image) {
        super();
        this.image = image;
        text(image, 'image');
    }
}
function cacheString(value, field) {
    if (typeof value !== 'string' || !value || /[\0\ud800-\udfff]/u.test(value)) {
        throw new Error(`Invalid cache ${field}`);
    }
    return value;
}
class Job extends Steps {
    name;
    #caches = [];
    static caches(job) {
        return job.#caches.map(({ key, paths }) => ({ key, paths: [...paths] }));
    }
    cache(declaration) {
        if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)
            || !Object.hasOwn(declaration, 'key') || !Object.hasOwn(declaration, 'paths')
            || Object.keys(declaration).length !== 2)
            throw new Error('Invalid cache declaration');
        const { key, paths } = declaration;
        if (this.#caches.length >= 4)
            throw new Error('Expected at most four caches per job');
        if (this.#caches.some(cache => cache.key === key))
            throw new Error('Duplicate cache key');
        if (!Array.isArray(paths) || !paths.length)
            throw new Error('Expected cache paths');
        // Keep exact strings. The runner resolves paths against the actual container roots.
        this.#caches.push({
            key: cacheString(key, 'key'),
            paths: Array.from(paths, path => cacheString(path, 'path')),
        });
        return this;
    }
    environment;
    constructor(name) {
        super();
        this.name = name;
        text(name, 'job name');
    }
    using(environment) {
        this.environment = environment;
        return this;
    }
}
class Branch {
    stages;
    id;
    constructor(stages, id) {
        this.stages = stages;
        this.id = id;
    }
    next(...branches) {
        return new Branch([...this.stages, branches], this.id);
    }
}
class Workflow {
    name;
    triggers = [];
    services = [];
    stages = [];
    state;
    environment;
    isRequired = false;
    constructor(name) {
        this.name = name;
        text(name, 'workflow name');
    }
    on(trigger) {
        if (this.triggers.includes(trigger))
            throw new Error('Duplicate trigger');
        this.triggers.push(trigger);
        return this;
    }
    onProposed() { return this.on('proposed'); }
    onLanded() { return this.on('landed'); }
    onCleanup() { return this.on('cleanup'); }
    only(state) {
        if (this.state)
            throw new Error('Only one state filter is allowed');
        this.state = state;
        return this;
    }
    onlyDraft() { return this.only('draft'); }
    onlyOpen() { return this.only('open'); }
    service(name) {
        this.services.push(text(name, 'service'));
        return this;
    }
    required() { this.isRequired = true; return this; }
    using(environment) {
        this.environment = environment;
        return this;
    }
    next(...branches) {
        this.stages.push(branches);
        return this;
    }
}
function resolveJob(job, workflow, needs) {
    const environment = job.environment ?? workflow.environment;
    if (!environment)
        throw new Error(`Missing environment for ${job.name}`);
    const base = Steps.read(environment);
    const local = Steps.read(job);
    const runner = local.runner ?? base.runner;
    if (!runner)
        throw new Error(`Missing runner for ${job.name}`);
    // A job's working directory applies only after the environment has been prepared.
    const steps = [...base.steps, ...local.steps.map(step => ({
            ...step, workingDirectory: step.workingDirectory ?? local.workingDirectory ?? base.workingDirectory,
        }))];
    const caches = Job.caches(job);
    if (!steps.length)
        throw new Error(`Missing steps for ${job.name}`);
    return {
        name: job.name, image: environment.image, runner, needs, steps,
        ...(caches.length ? { caches } : {}),
        workingDirectory: base.workingDirectory,
        environmentVariables: { ...base.environmentVariables, ...local.environmentVariables },
    };
}
function resolveWorkflow(workflow, jobs) {
    if (!workflow.triggers.length)
        throw new Error('Missing workflow trigger');
    if (workflow.state && !workflow.triggers.includes('proposed')) {
        throw new Error('State filters require onProposed()');
    }
    const resolved = new Map();
    // Sibling branches inherit the same dependencies. Only their terminal jobs
    // become prerequisites of the following stage.
    function visit(stages, parents) {
        for (const stage of stages) {
            if (!stage.length)
                throw new Error('Empty execution group');
            parents = stage.flatMap(branch => {
                if (!(branch instanceof Branch))
                    throw new Error('Unknown job reference');
                const id = branch.id;
                if (id === undefined)
                    return visit(branch.stages, parents);
                if (!Object.hasOwn(jobs, id))
                    throw new Error(`Unknown job: ${id}`);
                if (resolved.has(id))
                    throw new Error(`Duplicate job: ${id}`);
                resolved.set(id, resolveJob(jobs[id], workflow, parents));
                return visit(branch.stages, [id]);
            });
        }
        return parents;
    }
    visit(workflow.stages, []);
    if (!resolved.size)
        throw new Error('Missing workflow jobs');
    return {
        name: workflow.name, triggers: workflow.triggers, state: workflow.state,
        required: workflow.isRequired, services: workflow.services, jobs: Object.fromEntries(resolved),
    };
}
export function defineConfig(definition) {
    const { ci } = definition;
    if (!ci)
        return {};
    const environments = ci.environments?.({ container: image => new Environment(image), runner }) ?? {};
    const jobs = ci.jobs({ job: name => new Job(name), environments, runner });
    const refs = Object.fromEntries(Object.keys(jobs).map(id => [id, new Branch([], text(id, 'job ID'))]));
    const workflows = ci.workflows({
        workflow: name => new Workflow(name),
        environments,
        jobs: refs,
        parallel: (...branches) => new Branch([branches]),
    });
    if (!Object.keys(workflows).length)
        throw new Error('Missing workflows');
    return { ci: { workflows: Object.fromEntries(Object.entries(workflows).map(([id, workflow]) => [text(id, 'workflow ID'), resolveWorkflow(workflow, jobs)])) } };
}
